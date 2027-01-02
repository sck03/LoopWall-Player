import fs from 'node:fs';
import path from 'node:path';
import {chromium} from 'playwright';
const base=path.resolve(import.meta.dirname,'../examples');
fs.mkdirSync(path.join(base,'assets/clock'),{recursive:true});
const welcomeSvg=`<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1500" viewBox="0 0 1080 1500"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#163348"/><stop offset="1" stop-color="#187f70"/></linearGradient></defs><rect width="1080" height="1500" fill="url(#g)"/><circle cx="850" cy="270" r="300" fill="#7ae0b6" opacity=".13"/><circle cx="150" cy="1350" r="420" fill="#c4fff0" opacity=".08"/><text x="90" y="600" fill="#89e3c8" font-family="Segoe UI, sans-serif" font-size="36" letter-spacing="10">LOOPWALL MANAGER</text><text x="90" y="720" fill="white" font-family="Microsoft YaHei, sans-serif" font-size="92" font-weight="bold">欢迎光临</text><text x="95" y="815" fill="#cef2e5" font-family="Microsoft YaHei, sans-serif" font-size="34">横屏 · 竖屏 · 自由编排</text><rect x="95" y="925" width="150" height="8" rx="4" fill="#71e6b9"/></svg>`;
fs.writeFileSync(path.join(base,'assets/clock/index.html'),'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="style.css"><body><div><small>LOCAL CONTENT · 离线网页包</small><h1 id="clock">00:00:00</h1><p id="date"></p></div><script src="clock.js"></script></body></html>');
fs.writeFileSync(path.join(base,'assets/clock/style.css'),'html,body{height:100%;margin:0}body{display:grid;place-items:center;background:#101b24;color:#d6f5e9;font-family:Segoe UI,Microsoft YaHei,sans-serif}small{letter-spacing:3px;color:#79b7a7}h1{font-size:clamp(30px,12vw,150px);font-weight:300;letter-spacing:5px;margin:15px 0}p{color:#9fbeb4;margin:0}div{text-align:center}');
fs.writeFileSync(path.join(base,'assets/clock/clock.js'),"function tick(){const d=new Date();document.getElementById('clock').textContent=d.toLocaleTimeString('zh-CN',{hour12:false});document.getElementById('date').textContent=d.toLocaleDateString('zh-CN',{year:'numeric',month:'long',day:'numeric',weekday:'long'})}tick();setInterval(tick,1000);");
// The Android player decodes <img> with BitmapFactory, which cannot render SVG.
// Rasterise only at sample-generation time. The portable app needs no browser tools.
const browser = await chromium.launch(process.env.GARLIC_EXAMPLE_BROWSER
 ? {executablePath: process.env.GARLIC_EXAMPLE_BROWSER} : {});
try {
 const page = await browser.newPage({viewport:{width:1080,height:1500}, deviceScaleFactor:1});
 await page.setContent('<style>body{margin:0}svg{display:block}</style>'+welcomeSvg);
 await page.evaluate(()=>document.fonts.ready);
 await page.screenshot({path:path.join(base,'assets/welcome.png')});
} finally {
 await browser.close();
}
for(const landscape of [false,true]){
 const width=landscape?1920:1080,height=landscape?1080:1920,name=landscape?'横屏示例':'竖屏示例';
 const project={version:1,name,width,height,background:'#101b24',regions:[{id:'main',name:'欢迎画面与 H.264 视频',x:0,y:0,width:landscape?1440:1080,height:landscape?1080:1500,z:0,fit:'slice',repeat:'indefinite',items:[{id:'welcome-item',assetId:'welcome',duration:'6s',repeat:'1'},{id:'video-item',assetId:'video',duration:'4s',repeat:'1'}]},{id:'clock',name:'离线网页时钟',x:landscape?1440:0,y:landscape?0:1500,width:landscape?480:1080,height:landscape?1080:420,z:1,fit:'fill',repeat:'indefinite',items:[{id:'clock-item',assetId:'clock',duration:'indefinite',repeat:'1'}]}],assets:[{id:'welcome',name:'欢迎画面.png',kind:'image',source:'assets/welcome.png',entry:'',devicePath:'/sdcard/garlic-player/manager-demo/welcome.png',isDirectory:false},{id:'video',name:'无声 H.264 测试视频',kind:'video',source:'assets/test-h264.mp4',entry:'',devicePath:'/sdcard/garlic-player/manager-demo/test-h264.mp4',isDirectory:false},{id:'clock',name:'离线网页时钟',kind:'web',source:'assets/clock',entry:'index.html',devicePath:'/sdcard/garlic-player/manager-demo/clock/index.html',isDirectory:true}],device:{adbPath:'',address:'',root:'/sdcard/garlic-player',smilPath:`/sdcard/garlic-player/manager-demo/${landscape?'landscape':'portrait'}.smil`,packageName:'com.sagiadinos.garlic.player',activity:''},smilMode:'generated'};
 fs.writeFileSync(path.join(base,`${landscape?'landscape':'portrait'}.garlic.json`),JSON.stringify(project,null,2));
}
