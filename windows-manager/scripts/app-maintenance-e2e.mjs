/** Frontend-only IPC fixtures. Never connects to or modifies an Android device. */
import { chromium } from "playwright";
import { build } from "vite";
import react from "@vitejs/plugin-react";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const fixture = path.join(root, "validation/app-maintenance-fixture");
const output = path.join(root, "validation/app-maintenance");
await fs.mkdir(fixture, { recursive: true });
await fs.mkdir(output, { recursive: true });
const mockApi = path.join(fixture, "api.ts").replaceAll("\\", "/");
await fs.writeFile(
  mockApi,
  `export const desktop = true;
export const call = (command, args) => window.__maintenance.invoke(command, args);
export const chooseFiles = async () => ['E:/fixture/selected.apk'];
`,
);
await fs.writeFile(
  path.join(fixture, "index.html"),
  '<html lang="zh-CN"><head><meta charset="utf-8"></head><body><div id="root"></div><script type="module" src="/entry.tsx"></script></body></html>',
);
await fs.writeFile(
  path.join(fixture, "entry.tsx"),
  `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AppMaintenance } from '../../src/components/AppMaintenance';
import '../../src/styles.css';
import '../../src/workspace.css';
const hash = 'a'.repeat(64);
const status = { androidApi:25, androidVersion:'7.1.2', abis:['armeabi-v7a','armeabi'],
 homeActivity:'com.android.launcher3/.Launcher',
 player:{packageName:'com.sagiadinos.garlic.player',installed:true,versionName:'old',versionCode:10,testOnly:false},
 launcher:{packageName:'com.sagiadinos.garlic.launcher',installed:false,versionName:null,versionCode:null,testOnly:false},
 deviceOwner:{component:null,isLauncher:false,message:'尚未设置设备所有者'} };
const assets = [
 {id:1,name:'Player-armv7.apk',product:'player',abi:'armeabi-v7a',version:'test',buildType:'release',size:100,sha256:hash,downloadable:true,unavailableReason:null},
 {id:2,name:'Player-arm64.apk',product:'player',abi:'arm64-v8a',version:'test',buildType:'release',size:100,sha256:hash,downloadable:true,unavailableReason:null},
 {id:3,name:'Player-no-digest.apk',product:'player',abi:'armeabi-v7a',version:'test',buildType:'release',size:100,sha256:null,downloadable:false,unavailableReason:'GitHub 未提供 SHA-256 摘要'},
 {id:4,name:'Launcher-universal.apk',product:'launcher',abi:'universal',version:'test',buildType:'release',size:100,sha256:hash,downloadable:true,unavailableReason:null}
];
const state = window.__maintenance = {calls:[], offline:false, minSdk:25, abis:['armeabi-v7a'], confirm:true, testOnly:false, status,
 async invoke(command,args) {
  state.calls.push({command,args});
  if (command==='get_app_status') return structuredClone(status);
  if (command==='list_android_releases') {
   if(state.offline) throw new Error('网络不可用，请选择本地 APK');
   return [{id:1,tag:'fixture-v1',name:'前端测试发布',publishedAt:'2026-12-30T00:00:00Z',prerelease:false,htmlUrl:'https://github.com/sck03/LoopWall-Player/releases',assets}];
  }
  if(command==='download_android_asset') {const asset=assets.find(a=>a.id===args.assetId);return {...asset,path:'E:/fixture/download.apk',releaseId:1,assetId:asset.id};}
  if(command==='inspect_apk') return {path:args.path,appKind:args.appKind,packageName:status[args.appKind].packageName,versionName:'fixture-new',versionCode:20,minSdk:state.minSdk,targetSdk:29,abis:args.appKind==='launcher'?[]:state.abis,testOnly:state.testOnly,size:100,sha256:hash,warnings:['签名兼容性由 Android 包管理器检查']};
  if(command==='install_apk') {
   status[args.appKind]={...status[args.appKind],installed:true,versionName:'fixture-new',versionCode:20,testOnly:state.testOnly};
   const granted=args.appKind==='launcher' && args.attemptDeviceOwner && state.testOnly;
   if(granted) status.deviceOwner={component:status.launcher.packageName+'/.receiver.AdminReceiver',isLauncher:true,message:'测试设备所有者'};
   return {installed:true,appKind:args.appKind,packageName:status[args.appKind].packageName,versionName:'fixture-new',versionCode:20,deviceOwnerAttempted:args.attemptDeviceOwner,deviceOwnerSuccess:granted,deviceOwnerMessage:granted?'测试授权成功':args.attemptDeviceOwner?'设备已有账号，无法设置 Device Owner':'',log:['前端安装响应夹具，无真实设备操作']};
  }
  if(command==='set_launcher_home') {
   status.homeActivity=status.launcher.packageName+'/.MainActivity';
   return {success:true,message:'已确认普通桌面',log:[]};
  }
  if(command==='control_launcher') {
   return {success:true,message:'模拟请求已收到 '+args.action,log:[]};
  }
  if(command==='remove_test_owner') {
   status.deviceOwner={component:null,isLauncher:false,message:'尚未设置设备所有者'};
   return {success:true,message:'测试管理员已撤销',log:[]};
  }
  if(command==='attempt_device_owner') return {success:false,message:'设备已有账号，无法设置 Device Owner',log:['前端配置响应夹具']};
  throw new Error('Unexpected fixture command '+command);
 }
};
function Harness(){const [busy,setBusy]=useState(false);return <main style={{padding:24}}><p>前端测试夹具 · 不连接广告机</p><AppMaintenance visible config={{address:'fixture.invalid:5555',adbPath:'',root:'/sdcard/garlic-player',smilPath:'/sdcard/garlic-player/test.smil',packageName:status.player.packageName,activity:''}} busy={busy} run={async(label,fn)=>{setBusy(true);try{return await fn();}catch{return undefined;}finally{setBusy(false);}}} log={()=>{}} confirm={async()=>state.confirm} onDeviceSettings={()=>{}} /></main>}
createRoot(document.getElementById('root')).render(<Harness/>);
`,
);
await build({
  configFile: false,
  root: fixture,
  plugins: [
    {
      name: "maintenance-fixture-api",
      enforce: "pre",
      resolveId(source, importer) {
        if (
          source === "../../api" &&
          importer
            ?.replaceAll("\\", "/")
            .endsWith("/features/maintenance/useMaintenance.ts")
        )
          return mockApi;
      },
    },
    react(),
  ],
  build: { outDir: path.join(fixture, "dist"), emptyOutDir: true },
  logLevel: "error",
});
let dist = path.join(fixture, "dist");
const server = http.createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(
      new URL(request.url, "http://localhost").pathname,
    );
    const filename = path.resolve(
      dist,
      "." + (pathname === "/" ? "/index.html" : pathname),
    );
    if (!filename.startsWith(dist + path.sep)) {
      response.writeHead(403);
      response.end();
      return;
    }
    const data = await fs.readFile(filename);
    response.writeHead(200, {
      "Content-Type":
        ({ ".html": "text/html", ".js": "text/javascript", ".css": "text/css" }[
          path.extname(filename)
        ] || "application/octet-stream") + "; charset=utf-8",
    });
    response.end(data);
  } catch {
    response.writeHead(404);
    response.end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const report = {
  scope:
    "Production component with explicit frontend IPC fixtures; no real network downloads, APK installation, ADB or Device Owner changes",
  status: "running",
  checks: [],
  pageErrors: [],
};
let browser;
try {
  let executablePath = process.env.GARLIC_E2E_BROWSER_PATH;
  if (!executablePath)
    for (const candidate of [
      chromium.executablePath(),
      "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
      "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    ])
      if (
        await fs.access(candidate).then(
          () => true,
          () => false,
        )
      ) {
        executablePath = candidate;
        break;
      }
  browser = await chromium.launch({ headless: true, executablePath });
  const page = await browser.newPage({
    viewport: { width: 1480, height: 940 },
  });
  page.on("pageerror", (error) => report.pageErrors.push(String(error)));
  await page.goto("http://127.0.0.1:" + server.address().port);
  await page.getByRole("button", { name: "检测设备", exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.__maintenance.calls.length), 0);
  report.checks.push(
    "Mount performs no download, device detection, install or provisioning.",
  );
  const install = page.getByRole("button", {
    name: "安装 / 更新到广告机",
    exact: true,
  });
  assert.equal(await install.isDisabled(), true);
  await page.getByRole("button", { name: "检测设备", exact: true }).click();
  await page
    .getByText("Android 7.1.2 · API 25 · armeabi-v7a / armeabi")
    .waitFor();
  await page.evaluate(() => (window.__maintenance.offline = true));
  await page.getByRole("button", { name: "检查更新", exact: true }).click();
  await page
    .getByRole("alert")
    .getByText("网络不可用，请选择本地 APK")
    .waitFor();
  assert.equal(
    await page.getByText("下载及摘要校验完成", { exact: true }).count(),
    0,
  );
  report.checks.push(
    "Offline catalog failure remains visible and does not report successful download.",
  );
  await page.evaluate(() => (window.__maintenance.offline = false));
  await page.getByRole("button", { name: "检查更新", exact: true }).click();
  await page.getByText("Player-no-digest.apk", { exact: true }).waitFor();
  assert.equal(
    await page
      .locator(".maintenance-download")
      .filter({ hasText: "Player-no-digest.apk" })
      .getByRole("button", { name: "下载", exact: true })
      .isDisabled(),
    true,
  );
  await page.getByLabel("CPU 架构", { exact: true }).selectOption("device");
  assert.equal(
    await page.getByText("Player-arm64.apk", { exact: true }).count(),
    0,
  );
  assert.equal(
    await page.getByText("Player-armv7.apk", { exact: true }).count(),
    1,
  );
  report.checks.push(
    "Missing digests disable download; ABI device filter excludes arm64-only APKs from armv7 device.",
  );
  await page
    .locator(".maintenance-download")
    .filter({ hasText: "Player-armv7.apk" })
    .getByRole("button", { name: "下载", exact: true })
    .click();
  await page.getByText("下载及摘要校验完成", { exact: true }).waitFor();
  await page.locator(".maintenance-inspection h3").waitFor();
  assert.equal(await install.isEnabled(), true);
  await page.evaluate(() => (window.__maintenance.confirm = false));
  await install.click();
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  assert.equal(
    await page.evaluate(
      () =>
        window.__maintenance.calls.filter((c) => c.command === "install_apk")
          .length,
    ),
    0,
  );
  await page.evaluate(() => (window.__maintenance.confirm = true));
  await install.click();
  await page
    .getByRole("heading", {
      name: "播放器 Player已安装：fixture-new (20)",
      exact: true,
    })
    .waitFor();
  assert.equal(
    await page.evaluate(
      () =>
        window.__maintenance.calls
          .filter((c) => c.command === "install_apk")
          .at(-1).args.attemptDeviceOwner,
    ),
    false,
  );
  assert.equal(
    await page.evaluate(
      () =>
        window.__maintenance.calls
          .filter((c) => c.command === "install_apk")
          .at(-1).args.expectedSha256,
    ),
    "a".repeat(64),
  );
  report.checks.push(
    "Player download/inspection reaches install and never sends Device Owner provisioning.",
  );
  await page.evaluate(() => (window.__maintenance.minSdk = 26));
  await page.getByRole("button", { name: "选择本地 APK", exact: true }).click();
  await page
    .getByText("此 APK 至少需要 Android API 26，目标设备为 API 25。", {
      exact: true,
    })
    .waitFor();
  assert.equal(await install.isDisabled(), true);
  await page.evaluate(() => {
    window.__maintenance.minSdk = 25;
    window.__maintenance.abis = ["arm64-v8a"];
  });
  await page.getByRole("button", { name: "选择本地 APK", exact: true }).click();
  await page.getByText(/APK 架构 arm64-v8a 与设备.*不兼容/).waitFor();
  assert.equal(await install.isDisabled(), true);
  report.checks.push(
    "APK minSdk and ABI incompatibility keep installation disabled after local inspection.",
  );
  await page
    .getByLabel("本地 APK 对应应用", { exact: true })
    .selectOption("launcher");
  await page.getByRole("button", { name: "选择本地 APK", exact: true }).click();
  const provision = page.getByRole("checkbox", {
    name: /Launcher 安装成功后，自动尝试配置 Device Owner/,
  });
  await provision.waitFor();
  assert.equal(await provision.isChecked(), false);
  await install.click();
  await page
    .getByRole("heading", {
      name: "启动器 Launcher已安装：fixture-new (20)",
      exact: true,
    })
    .waitFor();
  assert.equal(
    await page.evaluate(
      () =>
        window.__maintenance.calls
          .filter((c) => c.command === "install_apk")
          .at(-1).args.attemptDeviceOwner,
    ),
    false,
  );
  await provision.check();
  await install.click();
  await page
    .getByText("Device Owner：设备已有账号，无法设置 Device Owner", {
      exact: true,
    })
    .waitFor();
  assert.equal(
    await page.evaluate(
      () =>
        window.__maintenance.calls
          .filter((c) => c.command === "install_apk")
          .at(-1).args.attemptDeviceOwner,
    ),
    true,
  );
  assert.equal(
    await page
      .getByRole("heading", {
        name: "启动器 Launcher已安装：fixture-new (20)",
        exact: true,
      })
      .isVisible(),
    true,
  );
  report.checks.push(
    "Launcher defaults to install only. Provisioning is opt-in and a denial is distinct from installation success.",
  );
  const openControls = async () => {
    for (const name of ["默认桌面与播放控制","高级管理权限 · 设备所有者"]) {
      const toggle = page.getByText(name,{exact:true});
      assert.equal(await toggle.evaluate(element => element.parentElement.open), false);
      await toggle.click();
    }
  };
  await openControls();
  const installsBefore = await page.evaluate(
    () =>
      window.__maintenance.calls.filter((c) => c.command === "install_apk")
        .length,
  );
  await page.getByRole("button", { name: "单独尝试配置", exact: true }).click();
  await page
    .getByRole("heading", { name: "Device Owner · 暂未完成", exact: true })
    .waitFor();
  assert.equal(
    await page.evaluate(
      () =>
        window.__maintenance.calls.filter((c) => c.command === "install_apk")
          .length,
    ),
    installsBefore,
  );
  report.checks.push(
    "Separate Device Owner action does not invoke package installation.",
  );
  const home = page.getByRole("button", { name: "设为普通默认桌面", exact: true });
  const revoke = page.getByRole("button", { name: "撤销测试管理权限", exact: true });
  const chooseLocal = page.getByRole("button", { name: "选择本地 APK", exact: true });
  assert.equal(await provision.isChecked(), false);
  assert.equal(await revoke.count(), 0);
  await page.evaluate(() => (window.__maintenance.testOnly = true));
  await chooseLocal.click();
  await page.getByText("测试包（testOnly）", { exact: true }).waitFor();
  await provision.check();
  await install.click();
  await revoke.waitFor();
  assert.equal(await home.isDisabled(), true);
  assert.equal(await provision.isChecked(), false);
  await page.evaluate(() => (window.__maintenance.testOnly = false));
  await chooseLocal.click();
  await page.getByText("请先撤销测试管理权限，再换用普通版 Launcher。").waitFor();
  assert.equal(await install.isDisabled(), true);
  await page.evaluate(() => (window.__maintenance.confirm = false));
  await revoke.click();
  assert.equal(await page.evaluate(() => window.__maintenance.calls.some(
    (call) => call.command === "remove_test_owner",
  )), false);
  await page.evaluate(() => (window.__maintenance.confirm = true));
  await revoke.click();
  await page.getByText("测试管理员已撤销", { exact: true }).waitFor();
  await revoke.waitFor({ state: "detached" });
  assert.equal(await install.isEnabled(), true);
  await install.click();
  await page.getByRole("heading", { name: "启动器 Launcher已安装：fixture-new (20)", exact: true }).waitFor();
  await home.click();
  await page.getByText("当前为 LoopWall Launcher", { exact: true }).waitFor();
  assert.equal(await home.isDisabled(), true);
  assert.deepEqual(
    await page.evaluate(() => window.__maintenance.calls.filter((call) =>
      ["remove_test_owner", "set_launcher_home", "attempt_device_owner"].includes(call.command)
    ).map((call) => call.command)),
    ["attempt_device_owner", "remove_test_owner", "set_launcher_home"],
  );
  report.checks.push(
    "Test owner blocks a regular APK. Cancellation does nothing. Revoking, updating and choosing ordinary HOME are separate actions with readback.",
  );
  const controls = [
    ["暂停自动播放", "pause"],
    ["临时进入系统桌面", "systemHome"],
    ["打开默认桌面设置", "homeSettings"],
    ["恢复播放", "resume"],
  ];
  const button = (name) => page.getByRole("button", { name, exact: true });
  const detect = () => button("检测设备").click();
  for (const [name] of controls) assert.equal(await button(name).isDisabled(), true);
  await page.evaluate(() => {
    const { status } = window.__maintenance;
    status.launcher.versionCode = 1004;
    status.launcher.versionName = "v1.0.0-loopwall.1004";
    status.deviceOwner.component = "managed.invalid/.Admin";
  });
  await detect();
  await page.getByText("受管设备请按管理策略操作。", { exact: true }).waitFor();
  for (const [name] of controls) assert.equal(await button(name).isDisabled(), true);
  await page.evaluate(() => {
    const { status } = window.__maintenance;
    status.deviceOwner.component = null;
    status.player.installed = false;
  });
  await detect();
  await page.getByText(/临时进入保留默认桌面/).waitFor();
  assert.equal(await button("恢复播放").isDisabled(), true);
  assert.equal(await button("临时进入系统桌面").isEnabled(), true);
  report.checks.push(
    "Old Launcher and managed devices block ordinary controls. Resume also requires an installed Player.",
  );
  await page.evaluate(() => {
    window.__maintenance.status.player.installed = true;
    window.__maintenance.confirm = false;
  });
  await detect();
  const callCount = await page.evaluate(() => window.__maintenance.calls.length);
  for (const [name] of controls) await button(name).click();
  assert.equal(await page.evaluate(() => window.__maintenance.calls.length), callCount);
  await page.evaluate(() => (window.__maintenance.confirm = true));
  for (const [name, action] of controls) {
    await button(name).click();
    await page.getByText("模拟请求已收到 " + action, { exact: true }).waitFor();
    await page.getByText("当前为 LoopWall Launcher", { exact: true }).waitFor();
  }
  assert.deepEqual(
    await page.evaluate((start) => window.__maintenance.calls.slice(start)
      .map(({command, args}) => [command, args?.action ?? null]), callCount),
    controls.flatMap(([, action]) => [["control_launcher", action], ["get_app_status", null]]),
  );
  report.checks.push(
    "All four maintenance actions require confirmation, send one fixed command and read back status without setting HOME, installing or requesting Device Owner.",
  );
  for (const viewport of [
    { width: 1480, height: 940 },
    { width: 1100, height: 700 },
    { width: 900, height: 650 },
  ]) {
    await page.setViewportSize(viewport);
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
      true,
    );
    assert.ok(
      (await page
        .locator("select")
        .first()
        .evaluate((element) =>
          Number.parseFloat(getComputedStyle(element).fontSize),
        )) >= 15,
    );
  }
  await page.setViewportSize({ width: 1480, height: 940 });
  await page.screenshot({
    path: path.join(output, "frontend-fixture.png"),
    fullPage: true,
  });
  report.checks.push(
    "1480/1100/900px layouts have no horizontal overflow and use >=15px form text.",
  );
  dist = path.join(root, "dist");
  await page.goto("http://127.0.0.1:" + server.address().port);
  await page.locator(".runtime-notice").waitFor();
  await page.locator(".runtime-notice").getByRole("checkbox").check();
  await page.getByRole("button", { name: "同意并继续", exact: true }).click();
  await page
    .locator(".sidebar nav")
    .getByRole("button", { name: /应用维护/ })
    .click();
  await page
    .getByText("请使用 Windows 桌面程序操作设备", { exact: true })
    .waitFor();
  await openControls();
  for (const label of [
    "检测设备",
    "检查更新",
    "选择本地 APK",
    "安装 / 更新到广告机",
    "单独尝试配置",
    "设为普通默认桌面",
    ...controls.map(([name]) => name),
  ])
    assert.equal(
      await page
        .locator(".maintenance-grid")
        .getByRole("button", { name: label, exact: true })
        .isDisabled(),
      true,
    );
  assert.equal(
    await page.getByText("下载及摘要校验完成", { exact: true }).count(),
    0,
  );
  await page.screenshot({
    path: path.join(output, "browser-preview.png"),
    fullPage: true,
  });
  report.checks.push(
    "Unmodified production browser preview explicitly disables native actions and shows no simulated success.",
  );
  assert.deepEqual(report.pageErrors, []);
  report.status = "passed";
} catch (error) {
  report.status = "failed";
  report.error = String(error?.stack || error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
  await fs.writeFile(
    path.join(output, "report.json"),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report, null, 2));
}
