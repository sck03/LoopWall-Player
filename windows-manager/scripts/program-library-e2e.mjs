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
  returnAt:0,primary:true,passwordEnabled:false,currentIndex:'daily.smil',root:'/app'};
const project = {name:'周末特展',smilMode:'generated',device:{address:'192.0.2.1:5555',adbPath:'private',activity:'private'}};
const pin = "abcd1234".repeat(8);
const state = window.fixture = {
  calls:[], logs:[], addresses:[], error:false,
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
      case 'login': case 'pair': case 'provision':
        lib.primary=a.op!=='login';
        if(a.op==='provision' && a.replace) throw Error("默认不应替换主管理器");
        if(lib.primary || a.remember) { state.addresses=[address]; reply.remembered=true; }
        break;
      case 'setPassword': case 'disablePassword': lib.passwordEnabled=a.op==='setPassword'; break;
      case 'invite': return {code:"00001111"};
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
 const ask=(title,description,fields=[],danger=false,submit)=>new Promise(resolve=>
    setSpec({title,description,fields,danger,submit,resolve}));
 const confirm=async (title,description,danger,submit)=>!!await ask(title,description,[],danger,submit);
 const log = line=>state.logs.push(line);
 return <><main style={{width:'100%',height:'100vh',overflow:'auto',padding:18}}>
 <ProgramLibrary visible project={project} run={async (label,fn)=>{try{return await fn()}catch(e){log(String(e))}}}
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
  page.setDefaultTimeout(5000);
  page.on("pageerror",e=>errors.push(String(e)));
  await page.goto("http://127.0.0.1:"+server.httpServer.address().port);
  const button=(name,parent=page)=>parent.getByRole("button",{name,exact:true});
  const click=(name,parent=page)=>button(name,parent).click();
  const dialog=page.locator("form.form-modal");
  const submit=()=>dialog.locator("[type=submit]").click();
  const row=name=>page.locator(".pl-row").filter({hasText:name});
  const has=text=>page.getByText(text,{exact:true}).first().waitFor();
  const connected=()=>has("daily.smil");
  const upload=async count=>{
    await click("投送当前工程");
    assert.equal(await dialog.locator("select").inputValue(),"store");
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
  await page.getByRole("alert").filter({hasText:"指纹不一致"}).waitFor();
  assert.deepEqual(errors,[]);
  console.log("Program library UI passed",await page.evaluate(()=>window.fixture.calls.join(" ")));
} finally {
  await browser?.close();
  await server.close();
}
