const fs = require("fs");
const path = require("path");
const https = require("https");
const http = require("http");
const { URL } = require("url");
const { execSync } = require("child_process");

// 自动安装依赖
function ensureDependencies() {
  const deps = ['marked'];
  for (const dep of deps) {
    try {
      require.resolve(dep);
    } catch (e) {
      console.log(`📦 安装依赖: ${dep}...`);
      execSync(`npm install ${dep} --no-save`, {
        stdio: 'inherit',
        cwd: __dirname
      });
    }
  }
}

ensureDependencies();

// 读取配置
const configPath = path.join(__dirname, "..", "config.json");
const config = JSON.parse(fs.readFileSync(configPath, "utf-8"));

const { appId, appSecret } = config;

// 缓存 access_token
let accessTokenCache = {
  token: null,
  expiresAt: 0,
};

// HTTP 请求封装
function request(url, options = {}) {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    const protocol = urlObj.protocol === "https:" ? https : http;

    const headers = { ...options.headers };
    if (options.body) {
      headers["Content-Length"] = Buffer.byteLength(options.body);
    }

    const req = protocol.request(
      url,
      {
        method: options.method || "GET",
        headers,
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          try {
            resolve(JSON.parse(data));
          } catch (e) {
            resolve(data);
          }
        });
      }
    );

    req.on("error", reject);

    if (options.body) {
      req.write(options.body);
    }

    req.end();
  });
}

// 上传文件（multipart/form-data）
function uploadFile(url, filePath, fieldName = "media") {
  return new Promise((resolve, reject) => {
    const boundary = "----WebKitFormBoundary" + Math.random().toString(36).substring(2);
    const fileName = path.basename(filePath);
    const fileContent = fs.readFileSync(filePath);
    const ext = path.extname(filePath).toLowerCase();

    // 根据扩展名确定 MIME 类型
    const mimeTypes = {
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.gif': 'image/gif',
    };
    const mimeType = mimeTypes[ext] || 'application/octet-stream';

    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="${fieldName}"; filename="${fileName}"\r\n` +
        `Content-Type: ${mimeType}\r\n\r\n`
      ),
      fileContent,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);

    const urlObj = new URL(url);
    const protocol = urlObj.protocol === "https:" ? https : http;

    const req = protocol.request(
      url,
      {
        method: "POST",
        headers: {
          "Content-Type": `multipart/form-data; boundary=${boundary}`,
          "Content-Length": body.length,
        },
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          try {
            resolve(JSON.parse(data));
          } catch (e) {
            resolve(data);
          }
        });
      }
    );

    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

// 获取 access_token
async function getAccessToken() {
  // 检查缓存
  if (accessTokenCache.token && Date.now() < accessTokenCache.expiresAt) {
    return accessTokenCache.token;
  }

  const url = `https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${appId}&secret=${appSecret}`;
  const result = await request(url);

  if (result.errcode) {
    throw new Error(`获取 access_token 失败: ${result.errmsg} (${result.errcode})`);
  }

  // 缓存 token，提前 5 分钟过期
  accessTokenCache = {
    token: result.access_token,
    expiresAt: Date.now() + (result.expires_in - 300) * 1000,
  };

  return result.access_token;
}

// 上传图片到微信素材库（用于正文图片）
async function uploadImage(imagePath) {
  const accessToken = await getAccessToken();
  const url = `https://api.weixin.qq.com/cgi-bin/media/uploadimg?access_token=${accessToken}`;

  const result = await uploadFile(url, imagePath);

  if (result.errcode) {
    throw new Error(`上传图片失败: ${result.errmsg} (${result.errcode})`);
  }

  return result.url;
}

// 上传封面图片（永久素材）
async function uploadThumbMedia(imagePath) {
  const accessToken = await getAccessToken();
  const url = `https://api.weixin.qq.com/cgi-bin/material/add_material?access_token=${accessToken}&type=image`;

  const result = await uploadFile(url, imagePath);

  if (result.errcode) {
    throw new Error(`上传封面图片失败: ${result.errmsg} (${result.errcode})`);
  }

  return result.media_id;
}

// 下载远程图片到本地临时文件
function downloadImage(imageUrl) {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(imageUrl);
    const protocol = urlObj.protocol === "https:" ? https : http;

    // 生成临时文件路径
    const ext = path.extname(urlObj.pathname) || '.jpg';
    const tempPath = path.join(__dirname, `temp_${Date.now()}${ext}`);
    const file = fs.createWriteStream(tempPath);

    protocol.get(imageUrl, (res) => {
      // 处理重定向
      if (res.statusCode === 301 || res.statusCode === 302) {
        file.close();
        fs.unlinkSync(tempPath);
        downloadImage(res.headers.location).then(resolve).catch(reject);
        return;
      }

      res.pipe(file);
      file.on("finish", () => {
        file.close();
        resolve(tempPath);
      });
    }).on("error", (err) => {
      fs.unlink(tempPath, () => {});
      reject(err);
    });
  });
}

// 处理文章中的图片
async function processImages(content, mdFilePath) {
  const imageRegex = /!\[([^\]]*)\]\(([^)]+)\)/g;
  const images = [];
  let match;

  // 收集所有图片
  while ((match = imageRegex.exec(content)) !== null) {
    images.push({
      fullMatch: match[0],
      alt: match[1],
      src: match[2],
    });
  }

  if (images.length === 0) {
    return content;
  }

  console.log(`📷 发现 ${images.length} 张图片，正在上传到微信...`);

  // 处理每张图片
  for (const img of images) {
    let localPath = null;
    let needCleanup = false;

    try {
      if (img.src.startsWith("http://") || img.src.startsWith("https://")) {
        // 远程图片，先下载到本地
        console.log(`   下载: ${img.src.substring(0, 50)}...`);
        localPath = await downloadImage(img.src);
        needCleanup = true;
      } else {
        // 本地图片
        const mdDir = path.dirname(mdFilePath);
        localPath = path.resolve(mdDir, img.src);

        if (!fs.existsSync(localPath)) {
          console.log(`   ⚠️ 图片不存在: ${localPath}`);
          continue;
        }
      }

      // 上传到微信
      console.log(`   上传: ${path.basename(localPath)}`);
      const wechatUrl = await uploadImage(localPath);

      // 替换图片链接
      content = content.replace(img.fullMatch, `![${img.alt}](${wechatUrl})`);
      console.log(`   ✅ 上传成功`);

      // 清理临时文件
      if (needCleanup && localPath) {
        fs.unlinkSync(localPath);
      }
    } catch (err) {
      console.log(`   ❌ 上传失败: ${err.message}`);
      if (needCleanup && localPath && fs.existsSync(localPath)) {
        fs.unlinkSync(localPath);
      }
    }
  }

  return content;
}

// 转换 Markdown 为微信 HTML
function convertToWechatHtml(content) {
  const { marked } = require("marked");
  const themeColor = "#2979ff";

  // 移除 frontmatter
  if (content.startsWith("---")) {
    content = content.replace(/^---\n[\s\S]*?\n---\n*/, "");
  }

  // 移除一级标题
  content = content.replace(/^# .+\n*/m, "");

  // 使用 marked 转换
  marked.setOptions({ gfm: true, breaks: true });
  let html = marked.parse(content);

  // 递归处理列表（支持嵌套）
  function processLists(html) {
    let changed = true;
    while (changed) {
      changed = false;

      // 先处理最内层的无序列表（不包含其他列表的）
      html = html.replace(/<ul>(?![\s\S]*<[uo]l>)([\s\S]*?)<\/ul>/g, (match, content) => {
        changed = true;
        const items = content.replace(/<li>([\s\S]*?)<\/li>/g, (m, text) => {
          return `<p style="margin: 5px 0; line-height: 1.8; font-size: 15px; color: #3f3f3f; padding-left: 15px;">• ${text.trim()}</p>`;
        });
        return `<section style="margin: 5px 0;">${items}</section>`;
      });

      // 再处理最内层的有序列表（不包含其他列表的）
      html = html.replace(/<ol>(?![\s\S]*<[uo]l>)([\s\S]*?)<\/ol>/g, (match, content) => {
        changed = true;
        let index = 0;
        const items = content.replace(/<li>([\s\S]*?)<\/li>/g, (m, text) => {
          index++;
          return `<p style="margin: 5px 0; line-height: 1.8; font-size: 15px; color: #3f3f3f;">${index}. ${text.trim()}</p>`;
        });
        return `<section style="margin: 10px 0;">${items}</section>`;
      });
    }
    return html;
  }

  html = processLists(html);

  // 添加内联样式
  html = html
    .replace(/<h2>/g, `<h2 style="margin: 25px 0 15px; font-size: 20px; font-weight: bold; color: ${themeColor};">`)
    .replace(/<h3>/g, `<h3 style="margin: 20px 0 10px; font-size: 16px; font-weight: bold; color: ${themeColor};">`)
    .replace(/<p>/g, '<p style="margin: 10px 0; line-height: 1.8; color: #3f3f3f; font-size: 15px;">')
    .replace(/<blockquote>/g, `<blockquote style="margin: 15px 0; padding: 10px 15px; background-color: rgba(41, 121, 255, 0.05); border-left: 4px solid ${themeColor}; color: #666;">`)
    .replace(/<code>/g, `<code style="background-color: rgba(41, 121, 255, 0.1); color: ${themeColor}; padding: 2px 5px; border-radius: 3px; font-family: Menlo, Monaco, monospace; font-size: 13px;">`)
    .replace(/<strong>/g, `<span style="font-weight: bold; color: ${themeColor};">`)
    .replace(/<\/strong>/g, "</span>")
    .replace(/<img /g, '<img style="max-width: 100%; height: auto; display: block; margin: 15px auto;" ')
    .replace(/<table>/g, '<table style="border-collapse: collapse; width: 100%; margin: 15px 0; font-size: 14px;">')
    .replace(/<th>/g, `<th style="border: 1px solid #ddd; padding: 8px; background-color: rgba(41, 121, 255, 0.1); font-weight: bold; color: ${themeColor};">`)
    .replace(/<td>/g, '<td style="border: 1px solid #ddd; padding: 8px;">');

  // 处理代码块
  html = html.replace(/<pre><code[^>]*>([\s\S]*?)<\/code><\/pre>/g, (match, code) => {
    const formattedCode = code.replace(/\n/g, "<br>").replace(/ {2}/g, "&nbsp;&nbsp;");
    return `<section style="margin: 15px 0; border-radius: 8px; overflow: hidden;">
      <section style="background-color: #2d2d2d; padding: 10px 15px;">
        <span style="display: inline-block; width: 12px; height: 12px; border-radius: 50%; background-color: #ff5f56; margin-right: 8px;"></span>
        <span style="display: inline-block; width: 12px; height: 12px; border-radius: 50%; background-color: #ffbd2e; margin-right: 8px;"></span>
        <span style="display: inline-block; width: 12px; height: 12px; border-radius: 50%; background-color: #27ca40;"></span>
      </section>
      <section style="background-color: #1e1e1e; padding: 15px; overflow-x: auto;">
        <p style="margin: 0; font-family: Menlo, Monaco, Consolas, monospace; font-size: 13px; line-height: 1.8; color: #d4d4d4;">${formattedCode}</p>
      </section>
    </section>`;
  });

  // 处理链接
  html = html.replace(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g, (match, href, text) => {
    if (href.startsWith("#")) return text;
    return `<span style="color: ${themeColor};">${text}</span>`;
  });

  return html;
}

// 提取文章标题
function extractTitle(content) {
  // 尝试从一级标题提取
  const h1Match = content.match(/^# (.+)$/m);
  if (h1Match) {
    return h1Match[1].trim();
  }

  // 尝试从 frontmatter 提取
  const frontmatterMatch = content.match(/^---\n[\s\S]*?title:\s*["']?([^"'\n]+)["']?[\s\S]*?\n---/);
  if (frontmatterMatch) {
    return frontmatterMatch[1].trim();
  }

  // 使用文件名
  return "未命名文章";
}

// 创建草稿
async function createDraft(article) {
  const accessToken = await getAccessToken();
  const url = `https://api.weixin.qq.com/cgi-bin/draft/add?access_token=${accessToken}`;

  const body = JSON.stringify({
    articles: [article],
  });

  const result = await request(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body,
  });

  if (result.errcode) {
    throw new Error(`创建草稿失败: ${result.errmsg} (${result.errcode})`);
  }

  return result.media_id;
}

// 主函数
async function main() {
  const args = process.argv.slice(2);

  if (args.length === 0) {
    console.log("❌ 请提供 Markdown 文件路径");
    console.log("使用方法: node publish-draft.js <markdown文件路径> [封面图片路径]");
    process.exit(1);
  }

  const mdFilePath = path.resolve(args[0]);
  const thumbPath = args[1] ? path.resolve(args[1]) : null;

  if (!fs.existsSync(mdFilePath)) {
    console.error(`❌ 文件不存在: ${mdFilePath}`);
    process.exit(1);
  }

  try {
    console.log("📝 读取文章内容...");
    let content = fs.readFileSync(mdFilePath, "utf-8");

    // 提取标题
    const title = extractTitle(content);
    console.log(`📌 文章标题: ${title}`);

    // 提取第一张图片作为备用封面
    let firstImagePath = null;
    const imageMatch = content.match(/!\[[^\]]*\]\(([^)]+)\)/);
    if (imageMatch) {
      const imgSrc = imageMatch[1];
      if (!imgSrc.startsWith("http://") && !imgSrc.startsWith("https://")) {
        const mdDir = path.dirname(mdFilePath);
        firstImagePath = path.resolve(mdDir, imgSrc);
      }
    }

    // 处理图片
    content = await processImages(content, mdFilePath);

    // 转换为微信 HTML
    console.log("🔄 转换为微信格式...");
    const htmlContent = convertToWechatHtml(content);

    // 上传封面图片
    let thumbMediaId = null;
    let coverPath = thumbPath;

    // 如果没有指定封面，使用文章第一张图片
    if (!coverPath && firstImagePath && fs.existsSync(firstImagePath)) {
      coverPath = firstImagePath;
      console.log(`🖼️ 使用文章第一张图片作为封面: ${path.basename(coverPath)}`);
    }

    if (coverPath) {
      if (fs.existsSync(coverPath)) {
        console.log("🖼️ 上传封面图片...");
        thumbMediaId = await uploadThumbMedia(coverPath);
        console.log(`   ✅ 封面图片上传成功`);
      } else {
        console.log(`⚠️ 封面图片不存在: ${coverPath}`);
      }
    } else {
      console.log("⚠️ 未找到可用的封面图片，将使用默认封面");
    }

    // 创建草稿
    console.log("📤 发布到草稿箱...");
    const article = {
      title: title,
      author: "",
      digest: "",
      content: htmlContent,
      content_source_url: "",
      thumb_media_id: thumbMediaId || "",
      need_open_comment: 0,
      only_fans_can_comment: 0,
    };

    const mediaId = await createDraft(article);

    console.log("");
    console.log("✨ 发布成功！");
    console.log(`📋 草稿 media_id: ${mediaId}`);
    console.log("");
    console.log("👉 请到微信公众号后台 -> 内容管理 -> 草稿箱 查看");

  } catch (err) {
    console.error(`❌ 发布失败: ${err.message}`);
    process.exit(1);
  }
}

main();
