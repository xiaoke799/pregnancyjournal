#!/usr/bin/env node
/**
 * tools/build/src_hash.js —— frontend/src 内容哈希（不是 mtime）
 *
 * 为什么要它（P2-17，2026-12-12）：
 *   「产物是否由当前源码构建」以前只按 mtime 判。源码只被 touch（内容没变、`git diff` 为空）
 *   也会判红 ⇒ 假红能把打包直接挡住；而 `build.ps1` 用的是同一套判据，挡的是同一类假红。
 *   mtime 只能证明「文件被动过」，证明不了「内容变了」。这里按文件内容算一个哈希，
 *   构建时把哈希写进 `.build-stamp.json`，判据优先比哈希、没有戳才回退 mtime。
 *
 * 用法：
 *   node tools/build/src_hash.js             # 打印当前源码哈希
 *   node tools/build/src_hash.js --write     # 构建后写 .build-stamp.json（frontend/package.json 的 build 尾巴调用）
 *   node tools/build/src_hash.js --check     # 与戳比对：0 一致 / 1 不一致或没有戳（fail-closed）
 *
 * 退出码：0 通过 / 1 不一致（--check）/ 2 用法错误
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const SRC = path.join(ROOT, 'frontend', 'src');
const STAMP = path.join(ROOT, '.build-stamp.json');
const EXT = /\.(ts|vue|js|css|scss|json)$/i;

/** 递归收集源码文件（相对路径 + 内容），**按相对路径排序**保证哈希稳定。 */
function collectFiles(dir = SRC) {
  const out = [];
  (function walk(d) {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!EXT.test(e.name)) continue;
      out.push(p);
    }
  })(dir);
  return out.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** 源码内容哈希：sha256(每个文件 "相对路径\0内容" 顺序拼接)。
 *  ⚠️ 内容先做 CRLF→LF 归一化：Windows 上 `git checkout` 会按 autocrlf 把 LF 改成 CRLF，
 *     同一份源码在 checkout 前后的字节不同 —— 直接哈希原始字节会把「行尾被 git 改写」
 *     误报成「内容变了」，等于把 P2-17 的假红换个形态又请回来。
 */
function hashSrc(dir = SRC) {
  const files = collectFiles(dir);
  const h = crypto.createHash('sha256');
  for (const f of files) {
    const rel = path.relative(ROOT, f).split(path.sep).join('/');
    const body = fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
    h.update(rel);
    h.update('\0');
    h.update(body);
    h.update('\0');
  }
  return { srcHash: h.digest('hex'), files: files.length };
}

function readStamp() {
  try { return JSON.parse(fs.readFileSync(STAMP, 'utf8')); } catch (e) { return null; }
}

function writeStamp() {
  const r = hashSrc();
  const stamp = {
    srcHash: r.srcHash,
    files: r.files,
    builtAt: new Date().toISOString(),
    note: '由 tools/build/src_hash.js 在 npm run build 末尾写入；判据优先比哈希，mtime 只做回退',
  };
  fs.writeFileSync(STAMP, JSON.stringify(stamp, null, 2) + '\n');
  return stamp;
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--write')) {
    const s = writeStamp();
    console.log(`构建戳已写入 ${path.relative(ROOT, STAMP)}  srcHash=${s.srcHash}  files=${s.files}`);
    return 0;
  }
  const cur = hashSrc();
  if (argv.includes('--check')) {
    const st = readStamp();
    if (!st || !st.srcHash) {
      console.error(`没有构建戳（${path.relative(ROOT, STAMP)} 缺失）—— 先 cd frontend && npm run build`);
      return 1;
    }
    if (st.srcHash !== cur.srcHash) {
      console.error(`源码内容与构建戳不一致：当前 ${cur.srcHash.slice(0, 12)} / 戳 ${String(st.srcHash).slice(0, 12)}（先重建前端）`);
      return 1;
    }
    console.log(`源码内容与构建戳一致（${cur.srcHash.slice(0, 12)}，${cur.files} 个文件）`);
    return 0;
  }
  console.log(cur.srcHash);
  return 0;
}

module.exports = { hashSrc, readStamp, writeStamp, STAMP, SRC };
// 纯静态脚本：收尾用 process.exitCode（不 process.exit），让 stdout 刷干净、也过 harness 纪律闸
if (require.main === module) process.exitCode = main();
