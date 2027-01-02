/** Exercise the production library and dialogs with a local, in-memory IPC fixture. */
import { chromium } from "playwright";
import { build, preview } from "vite";
import react from "@vitejs/plugin-react";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const fixture = path.join(root, "validation/program-library-fixture");
await fs.mkdir(fixture, {recursive:true});
const mockApi = path.join(fixture, "api.ts").replaceAll("\\", "/");
await fs.writeFile(mockApi, `
export const isTauri = () => true;
export const invoke = (command, args) => window.fixture.invoke(command, args);
export const save = async ({defaultPath}) => "E:/fixture/" + defaultPath;
export const open = async () => { throw Error("Unexpected file chooser"); };
`);
await fs.writeFile(path.join(fixture, "index.html"), `
<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8">
<body><div id="root"></div><script type="module" src="/entry.tsx"></script></body></html>`);
await fs.writeFile(path.join(fixture, "entry.tsx"), `
import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ProgramLibrary} from '../../src/components/ProgramLibrary';
import {FormDialog} from '../../src/components/FormDialog';
import '../../src/styles.css';
import '../../src/workspace.css';

const make = (id,name,managed=true) => ({
  id,name,index:managed ? '/app/'+id+'/index.smil' : '/sdcard/garlic-player/'+name,
  managed,createdAt:Date.now(),bytes:12345678,count:managed?3:1,
  current:!managed,hidden:false,available:true,returnTarget:false
});
const lib = {programs:[make('old-1','daily.smil',false)],freeBytes:1234567890,
  returnAt:0,primary:true,passwordEnabled:false,currentIndex:'daily.smil',root:'/app',previewSupported:true};
const project = {regions:[{items:[{assetId:"used"}]}],assets:[{id:"used"},{id:"unused"}],name:'周末特展',smilMode:'generated',device:{address:'192.0.2.1:5555',adbPath:'private',
  root:'/sdcard/garlic-player',smilPath:'/sdcard/garlic-player/manager.smil',
  packageName:'com.sagiadinos.garlic.player',activity:'private'}};
const pin = "abcd1234".repeat(8);
const canvas = document.createElement('canvas');
canvas.width=640; canvas.height=360;
const context=canvas.getContext('2d');
context.fillStyle='#145f55'; context.fillRect(0,0,640,360);
context.fillStyle='white'; context.font='30px sans-serif'; context.fillText('LoopWall preview fixture',45,180);
const state = window.fixture = {
  calls:[], logs:[], addresses:[], error:false,previewError:false,invalidPreview:false,holdPreview:false,
  previewCount:0,previewActive:0,previewMax:0,previewConfigs:[],previewThumbnails:[],previewSource:undefined,screenError:undefined,
  setSupported:value=>lib.previewSupported=value,
  async invoke(cmd,{address,action:a}) {
    if(cmd!=='manage_programs') throw Error(cmd);
    state.calls.push(a.op);
    if(a.op==='profiles') return {addresses:state.addresses};
    if(address!=='192.0.2.1:19876') throw Error("地址不正确");
    if(a.op==='probe') return {fingerprint:pin};
    if(a.op==='forget') return {addresses:a.permanent ? state.addresses=[] : state.addresses};
    const p = lib.programs.find(p=>p.id===a.id);
    const reply = {fingerprint:pin};
    if(state.error) throw Error("设备证书指纹不一致");
    switch (a.op) {
      case 'preview':
        state.previewCount++; state.previewActive++;
        state.previewConfigs.push(structuredClone(a.config));
        state.previewThumbnails.push(a.thumbnail===true);
        state.previewMax=Math.max(state.previewMax,state.previewActive);
        const source=state.previewSource,screenError=state.screenError;
        try {
          if(state.holdPreview) await new Promise(resolve=>state.releasePreview=resolve);
          if(state.previewError) throw Error('模拟画面接口暂时断开');
          return {preview:{capturedAt:Date.now()-86400000,width:1920,height:1080,
            state:'showing',missingLayers:0,source,screenError,
            dataUrl:state.invalidPreview ? 'data:image/jpeg;base64,/9j/2Q==' : canvas.toDataURL(source==='screen'?'image/png':'image/jpeg'),
            video:{positionMs:state.previewCount*5000,durationMs:120000,playing:true}}};
        } finally { state.previewActive--; }
      case 'login': case 'pair': case 'provision':
        lib.primary=a.op!=='login';
        if(a.op==='provision' && a.replace) throw Error("默认不应替换主管理器");
        if(lib.primary || a.remember) { state.addresses=[address]; reply.remembered=true; }
        break;
      case 'setPassword': case 'disablePassword': lib.passwordEnabled=a.op==='setPassword'; break;
      case 'invite': return {code:"00001111"};
      case 'check':
        if (a.directory!==lib.root || a.project.assets.length!==1 || a.project.assets[0].id!=="used") throw Error("节目预检未使用独立副本");
        return {count:3,bytes:12345678,warnings:["目录包含网页依赖"]};
      case 'upload':
        if(a.project.device.address || a.project.device.adbPath || a.project.device.activity)
          throw Error("包含设备设置");
        reply.uploaded=String(lib.programs.length).padStart(8,"0")+"a".repeat(24);
        lib.programs.push(make(reply.uploaded,a.project.name));
        break;
      case 'play':
        for(const n of lib.programs) {
          n.returnTarget=!!a.until && (lib.returnAt ? n.returnTarget : n.current);
          n.current=n.id===a.id;
        }
        lib.returnAt=a.until;
        lib.currentIndex=lib.programs.find(n=>n.current)?.index || '';
        break;
      case 'cancelReturn': lib.returnAt=0; lib.programs.forEach(n=>n.returnTarget=false); break;
      case 'remove':
        if(p.current || p.returnTarget || a.purge && !p.managed) throw Error("节目受保护");
        if(a.purge) lib.programs=lib.programs.filter(n=>n!==p);
        else p.hidden=true;
        break;
      case 'restore': p.hidden=false; break;
      case 'files': return {files:[{path:p.managed?"index.smil":p.name,size:300,sha256:"b".repeat(64)}]};
      case 'download': state.download=a.destination; return {};
      case 'list': break;
      default: throw Error(a.op);
    }
    lib.deviceTime=Date.now();
    return structuredClone({...reply,library:lib});
  }
};
function Harness(){
 const [spec,setSpec] = useState(null);
 const [visible,setVisible] = useState(true);
 const [device,setDevice] = useState(project.device);
 state.setVisible=setVisible;
 state.setDevice=patch=>setDevice(previous=>({...previous,...patch}));
 state.renderCount=(state.renderCount||0)+1;
 const ask=(title,description,fields=[],danger=false,submit)=>new Promise(resolve=>
    setSpec({title,description,fields,danger,submit,resolve}));
 const confirm=async (title,description,danger,submit)=>!!await ask(title,description,[],danger,submit);
 const log = line=>state.logs.push(line);
 return <><main style={{width:'100%',height:'100vh',overflow:'auto',padding:18}}>
 <ProgramLibrary onTarget={()=>{}} visible={visible} project={{...project,device}} run={async (label,fn)=>{try{return await fn()}catch(e){log(String(e))}}}
      ask={ask} confirm={confirm} log={log} onDeviceSettings={()=>{}}/>
 </main>{spec && <FormDialog spec={spec} close={()=>setSpec(null)}/>}</>
}
createRoot(document.getElementById("root")).render(<Harness/>);
`);
await build({
  configFile:false, root:fixture, logLevel:"error",
  // Keep the real type-safe IPC adapter in this test. Only the native host is simulated.
  resolve:{alias:{"@tauri-apps/api/core":mockApi,"@tauri-apps/plugin-dialog":mockApi}},
  plugins:[react()],
});
const server = await preview({configFile:false, root:fixture, logLevel:"error",preview:{host:"127.0.0.1",port:0}});
let browser;
try {
  let executablePath = process.env.GARLIC_E2E_BROWSER_PATH;
  for (const candidate of [chromium.executablePath(),
      "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
      "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
      "C:/Program Files/Google/Chrome/Application/chrome.exe"]) {
    if (!executablePath && await fs.access(candidate).then(()=>true,()=>false)) executablePath=candidate;
  }
  browser=await chromium.launch({headless:true,executablePath});
  const page=await browser.newPage({viewport:{width:1280,height:840}});
  const errors=[];
  page.setDefaultTimeout(10000);
  page.on("pageerror",e=>errors.push(String(e)));
  const clockTime=new Date();
  await page.clock.install({time:clockTime});
  // install starts a running clock; pause ahead of its installation time so
  // scheduling delays cannot make pauseAt attempt to move time backwards.
  await page.clock.pauseAt(new Date(clockTime.getTime()+60_000));
  await page.goto("http://127.0.0.1:"+server.httpServer.address().port);
  const button=(name,parent=page)=>parent.getByRole("button",{name,exact:true});
  const click=(name,parent=page)=>button(name,parent).click();
  const dialog=page.locator("form.form-modal");
  const submit=()=>dialog.locator("[type=submit]").click();
  const row=name=>page.locator(".pl-row").filter({hasText:name});
  const has=text=>page.getByText(text,{exact:true}).first().waitFor();
  const connected=()=>has("daily.smil");
  // Receiving metadata precedes JPEG decoding and React committing the frame.
  // Wait for the rendered result before advancing the simulated clock.
  const ready=()=>page.waitForFunction(()=> {
    const image=document.querySelector(".pl-preview-stage img");
    return image?.complete && image.naturalWidth>0 && !document.querySelector(".pl-preview-spin");
  },undefined,{polling:50});
  const upload=async count=>{
    await click("投送当前工程");
    assert.equal(await dialog.locator("select").inputValue(),"store");
    await submit();
    await dialog.getByText("确认投送",{exact:true}).waitFor();
    assert.match(await dialog.innerText(),/目录包含网页依赖/);
    await submit();
    await page.waitForFunction(n=>document.querySelectorAll(".pl-row").length===n,count+1);
  };
  await click("通过 ADB 开通");
  await page.setViewportSize({width:600,height:720});
  assert.ok(await page.locator(".pl").evaluate(node=>node.scrollWidth<=node.clientWidth+1));
  await page.setViewportSize({width:1280,height:840});
  await click("开通长期管理");
  assert.equal(await dialog.locator("select").inputValue(),"no");
  await submit();
  await connected();
  const previewImage=page.locator('.pl-preview-stage img');
  await previewImage.waitFor();
  assert.ok(await previewImage.evaluate(image=>image.complete && image.naturalWidth>0));
  const sourceInfo=page.locator('.pl-preview > .pl-preview-source');
  assert.match(await sourceInfo.innerText(),/应用画面 · 可能缺少网页或视频图层/);
  assert.match(await sourceInfo.innerText(),/同一设备已授权的 ADB/);
  assert.match(await page.locator('.pl-preview-meta').innerText(),/设备截图时间/);
  assert.deepEqual(await page.evaluate(()=>window.fixture.previewConfigs[0]),{
    address:'192.0.2.1:5555',adbPath:'private',root:'/sdcard/garlic-player',
    smilPath:'/sdcard/garlic-player/manager.smil',packageName:'com.sagiadinos.garlic.player',activity:'private'});
  await page.getByText(/视频进度 0:05 \/ 2:00/).waitFor();
  // A deliberately skewed device timestamp must not age a newly received frame.
  assert.doesNotMatch(await page.locator('.pl-preview-meta').innerText(),/已过期|上次画面/);
  const count=()=>page.evaluate(()=>window.fixture.previewCount);
  const initialCount=await count();
  const renders=await page.evaluate(()=>window.fixture.renderCount);
  await page.evaluate(()=>window.fixture.setDevice({}));
  await page.waitForFunction(n=>window.fixture.renderCount>n,renders);
  assert.equal(await count(),initialCount,'an equivalent config object must not restart capture');
  await page.clock.fastForward(5000);
  await page.waitForFunction(()=>window.fixture.previewCount===2);
  await ready();
  await click('暂停自动刷新');
  const pausedCount=await count();
  await page.clock.fastForward(10000);
  assert.equal(await count(),pausedCount);
  await click('刷新画面');
  await page.waitForFunction(n=>window.fixture.previewCount===n+1,pausedCount);
  await ready();
  await click('放大预览');
  await page.locator('dialog.pl-preview-dialog[open]').waitFor();
  assert.match(await page.locator('dialog.pl-preview-dialog').innerText(),/同一设备已授权的 ADB/);
  assert.match(await page.locator('dialog.pl-preview-dialog').innerText(),/设备截图时间/);
  await page.keyboard.press('Escape');
  await page.locator('dialog.pl-preview-dialog[open]').waitFor({state:'detached'});
  assert.equal(await button('放大预览').evaluate(node=>node===document.activeElement),true);
  await click('恢复自动刷新');
  await page.waitForFunction(n=>window.fixture.previewCount>n+1,pausedCount);
  await ready();
  await page.setViewportSize({width:600,height:720});
  assert.equal(await page.locator('.pl').evaluate(node=>node.scrollWidth<=node.clientWidth+1),true);
  await page.setViewportSize({width:1280,height:840});
  await page.screenshot({path:path.join(fixture,'preview.png'),fullPage:true});
  await page.evaluate(()=>window.fixture.previewError=true);
  await click('刷新画面');
  await page.getByRole('alert').filter({hasText:'模拟画面接口暂时断开'}).waitFor();
  assert.equal(await previewImage.count(),1);
  await page.getByText(/以下为上次画面/).waitFor();
  const failureCount=await count();
  await page.clock.fastForward(9999);
  assert.equal(await count(),failureCount);
  await page.clock.fastForward(1);
  await page.waitForFunction(n=>window.fixture.previewCount===n+1,failureCount);
  await page.evaluate(()=>window.fixture.previewError=false);
  await click('刷新画面');
  await page.getByRole('alert').filter({hasText:'模拟画面接口暂时断开'}).waitFor({state:'detached'});
  const usableImage=await previewImage.getAttribute('src');
  await page.evaluate(()=>window.fixture.invalidPreview=true);
  await click('刷新画面');
  await page.getByRole('alert').filter({hasText:'播放器返回的画面无法显示'}).waitFor();
  assert.equal(await previewImage.getAttribute('src'),usableImage);
  assert.equal(await previewImage.evaluate(image=>image.complete && image.naturalWidth>0),true);
  await page.getByText(/以下为上次画面/).waitFor();
  await page.evaluate(()=>window.fixture.invalidPreview=false);
  await click('刷新画面');
  await page.getByRole('alert').filter({hasText:'播放器返回的画面无法显示'}).waitFor({state:'detached'});
  // A held reply belongs to the old ADB configuration. It must neither remain
  // visible after editing settings nor appear while the new capture is pending.
  await page.evaluate(()=>window.fixture.holdPreview=true);
  await click('刷新画面');
  await page.waitForFunction(()=>window.fixture.previewActive===1);
  await page.evaluate(()=>{
    window.fixture.previewSource='screen';
    window.fixture.setDevice({address:'192.0.2.2:5555'});
  });
  await previewImage.waitFor({state:'detached'});
  await page.evaluate(()=>window.fixture.releasePreview());
  await page.waitForFunction(()=>window.fixture.previewActive===0);
  assert.equal(await previewImage.count(),0);
  await page.clock.fastForward(250);
  await page.waitForFunction(()=>window.fixture.previewActive===1);
  assert.equal(await previewImage.count(),0);
  assert.equal(await page.evaluate(()=>window.fixture.previewConfigs.at(-1).address),'192.0.2.2:5555');
  await page.evaluate(()=>{window.fixture.holdPreview=false;window.fixture.releasePreview()});
  await previewImage.waitFor();
  assert.match(await previewImage.getAttribute('src'),/^data:image\/png;base64,/);
  assert.equal(await sourceInfo.innerText(),'设备屏幕 · 已授权 ADB');
  assert.match(await page.locator('.pl-preview-meta').innerText(),/电脑截图时间/);
  await click('放大预览');
  await page.locator('dialog.pl-preview-dialog[open]').waitFor();
  assert.match(await page.locator('dialog.pl-preview-dialog').innerText(),/设备屏幕 · 已授权 ADB/);
  assert.match(await page.locator('dialog.pl-preview-dialog').innerText(),/电脑截图时间/);
  await page.keyboard.press('Escape');
  await page.evaluate(()=>{
    window.fixture.previewSource='application';
    window.fixture.screenError='同一设备的 ADB 尚未授权';
    window.fixture.setDevice({address:'192.0.2.1:5555'});
  });
  await sourceInfo.getByText(/同一设备的 ADB 尚未授权/).waitFor();
  assert.match(await sourceInfo.innerText(),/可能缺少网页或视频图层/);
  assert.match(await page.locator('.pl-preview-meta').innerText(),/设备截图时间/);
  // The next response is held until after navigation, so it cannot repopulate
  // the hidden page or race its replacement request.
  await page.evaluate(()=>window.fixture.holdPreview=true);
  await click('刷新画面');
  await page.waitForFunction(()=>window.fixture.previewActive===1);
  await page.evaluate(()=>window.fixture.setVisible(false));
  await previewImage.waitFor({state:'detached'});
  await page.evaluate(()=>{window.fixture.holdPreview=false;window.fixture.releasePreview()});
  await page.waitForFunction(()=>window.fixture.previewActive===0);
  assert.equal(await previewImage.count(),0);
  await page.evaluate(()=>window.fixture.setVisible(true));
  await previewImage.waitFor();
  await page.evaluate(()=>{
    Object.defineProperty(document,'hidden',{configurable:true,value:true});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await previewImage.waitFor({state:'detached'});
  const hiddenCount=await count();
  await page.clock.fastForward(30000);
  assert.equal(await count(),hiddenCount);
  await page.evaluate(()=>{
    Object.defineProperty(document,'hidden',{configurable:true,value:false});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await previewImage.waitFor();
  await page.getByLabel("预览刷新间隔").selectOption("0");
  const manualStart = await count();
  await page.clock.fastForward(60000);
  assert.equal(await count(),manualStart);
  await page.getByLabel("画面质量").selectOption("thumbnail");
  await previewImage.waitFor({state:"detached"});
  await click("刷新画面");
  await ready();
  assert.equal(await page.evaluate(()=>window.fixture.previewCount),manualStart+1);
  assert.equal(await page.evaluate(()=>window.fixture.previewThumbnails.at(-1)),true);
  assert.equal(await page.evaluate(()=>window.fixture.previewConfigs.at(-1)===undefined),true);
  await click("收起画面并停止刷新");
  await previewImage.waitFor({state:"detached"});
  await click("显示播放器画面");
  assert.equal(await page.getByLabel("预览刷新间隔").inputValue(),"0");
  await page.getByLabel("画面质量").selectOption("auto");
  await page.getByLabel("预览刷新间隔").selectOption("5000");
  await previewImage.waitFor();
  await page.evaluate(()=>window.fixture.setSupported(false));
  await click('刷新');
  await has('这台播放器暂不支持画面预览');
  assert.equal(await previewImage.count(),0);
  const unsupportedCount=await count();
  await page.clock.fastForward(10000);
  assert.equal(await count(),unsupportedCount);
  await page.evaluate(()=>window.fixture.setSupported(true));
  await click('刷新');
  await previewImage.waitFor();
  await page.evaluate(()=>window.fixture.holdPreview=true);
  await click('刷新画面');
  await page.waitForFunction(()=>window.fixture.previewActive===1);
  await click('断开');
  await click('已保存授权');
  await page.getByLabel('广告机 IP 与管理端口').press('Enter');
  await connected();
  assert.equal(await previewImage.count(),0);
  assert.equal(await page.evaluate(()=>window.fixture.previewActive),1);
  await page.evaluate(()=>{window.fixture.holdPreview=false;window.fixture.releasePreview()});
  await page.waitForFunction(()=>window.fixture.previewActive===0);
  await page.clock.fastForward(250);
  await previewImage.waitFor();
  assert.equal(await page.evaluate(()=>window.fixture.previewMax),1);
  assert.equal(await page.evaluate(()=>window.fixture.logs.some(log=>log.includes('preview'))),false);
  await click("授权管理");
  await click("设置固定密码");
  for(const field of await dialog.locator('input[type="password"]').all()) await field.fill("sample-only-0123");
  await submit();
  await button("修改固定密码").waitFor();
  await click("转移主管理权");
  await submit();
  await dialog.getByText(/00001111/).waitFor();
  await submit();
  await click("授权管理");
  await upload(1);
  await upload(2);
  assert.equal(await row("周末特展").count(),2);
  assert.equal(await row("daily.smil").locator("button.icon-btn").isDisabled(),true);
  await click("临时播放",row("00000001"));
  assert.match(await dialog.innerText(),/daily.smil/);
  await submit();
  await button("取消定时").waitFor();
  for(const name of ["daily.smil","00000001"])
    assert.equal(await row(name).locator("button.icon-btn").isDisabled(),true);
  await page.setViewportSize({width:840,height:780});
  await page.screenshot({path:path.join(fixture,"scheduled.png")});
  assert.equal(await page.locator(".pl").evaluate(node=>node.scrollWidth<=node.clientWidth+1),true);
  await click("文件",row("daily.smil"));
  await page.getByText(/旧节目素材可能/).waitFor();
  await click("下载");
  assert.equal(await page.evaluate(()=>window.fixture.download),"E:/fixture/daily.smil");
  await click("返回节目库");
  await click("移除节目",row("00000002"));
  assert.equal(await dialog.locator("select").inputValue(),"hide");
  await submit();
  await click("已移除 · 1");
  await click("恢复");
  await click("播放列表");
  await click("移除节目",row("00000002"));
  await dialog.locator("select").selectOption("purge");
  await submit();
  await dialog.getByText(/无法撤销/).waitFor();
  await click("取消",dialog);
  assert.equal(await row("周末特展").count(),2);
  await click("移除节目",row("00000002"));
  await dialog.locator("select").selectOption("purge");
  await submit();
  await click("永久删除",dialog);
  await row("00000002").waitFor({state:"detached"});
  await click("立即播放",row("daily.smil"));
  assert.match(await dialog.innerText(),/定时切回将取消/);
  await submit();
  await button("取消定时").waitFor({state:"detached"});
  await click("断开");
  await click("已保存授权");
  await page.getByLabel("广告机 IP 与管理端口").press("Enter");
  await connected();
  await click("断开");
  await click("通过 ADB 开通");
  await click("开通长期管理");
  assert.equal(await dialog.locator("select").inputValue(),"no");
  await click("核对并连接",dialog);
  await connected();
  await click("断开");
  await click("配对码");
  await click("读取指纹并连接");
  assert.match(await dialog.innerText(),/ABCD1234/);
  await dialog.locator("input").fill("00001111");
  await submit();
  await connected();
  await click("断开");
  await click("固定密码");
  await click("读取指纹并连接");
  assert.match(await dialog.innerText(),/ABCD1234/);
  await dialog.locator("input").fill("sample-only-0123");
  await submit();
  await connected();
  await click("授权管理");
  await page.getByText(/仅主管理器可以修改密码/).waitFor();
  for(const name of ["设置固定密码","修改固定密码","转移主管理权","停用密码"])
    assert.equal(await button(name).count(),0);
  await page.evaluate(()=>window.fixture.error=true);
  await click("刷新");
  await page.getByRole("alert").filter({hasText:"指纹不一致"}).first().waitFor();
  assert.deepEqual(errors,[]);
  console.log("Program library browser mock IPC tests passed",await page.evaluate(()=>window.fixture.calls.join(" ")));
} catch (error) {
  // A failed CI run should identify its assertion even when the runner log is unavailable.
  const line = String(error.stack).match(/program-library-e2e\.mjs:(\d+):/)?.[1];
  if (process.env.GITHUB_ACTIONS && line) {
    const kind = error.name === "TimeoutError" ? "UI timeout" : "UI assertion";
    console.error(`::error file=windows-manager/scripts/program-library-e2e.mjs,line=${line}::Program library ${kind} failed at line ${line}`);
  }
  throw error;
} finally {
  await browser?.close();
  await server.close();
}
