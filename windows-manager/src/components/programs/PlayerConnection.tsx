import { useState } from "react";
import { ListVideo, Monitor, ShieldCheck, Wifi } from "lucide-react";
import { prettyPin } from "../../programs";
import type { DeviceConfig } from "../../types";
import { Button, FieldRow } from "../ui";
import type { LibraryHost, ProgramSession } from "./useProgramSession";

type Method = "saved" | "login" | "pair" | "provision";
const methods: [Method, string][] = [
  ["saved","已保存授权"], ["login","固定密码"], ["pair","配对码"], ["provision","通过 ADB 开通"],
];

type Props = Pick<LibraryHost, "ask" | "confirm" | "log"> & {
  device: DeviceConfig;
  session: ProgramSession;
  onDeviceSettings: () => void;
};

export function PlayerConnection({device, session, onDeviceSettings, ask, confirm, log}: Props) {
  const {address, setAddress, saved, profiles, perform, disconnect, error, clearError} = session;
  const adb = device.address;
  const [selection, setMethod] = useState<Method>();
  const method = selection ?? (profiles.length ? "saved" : adb ? "provision" : "login");

  async function connect() {
    if (method === "saved") return perform("连接播放器",{op:"list"});
    if (method === "provision") {
      const values = await ask("通过已授权的 ADB 开通",
        saved ? `通过 ${adb} 核对 ${address.trim()} 的设备身份。默认保留本机主管理授权，核对失败不会替换授权。` : `将在 ${adb} 上启用播放器管理端口 ${address.trim()}。以后可直接连接，无需 ADB 或到屏幕前查看配对码。`,
        [{key:"replace",label:"已有主管理器时",value:"no",options:[
          {value:"no",label:"保留原授权，核对本机已保存的设备指纹"},
          {value:"yes",label:"重新授权给本机，原主管理器将失效"},
        ]}], false,saved ? "核对并连接" : "开通并连接");
      if (!values) return;
      const replace = values.replace === "yes";
      if (replace && !await confirm("替换主管理器",`确认替换 ${adb} 上原有的长期管理授权？固定密码保持不变。`,true,"替换授权")) return;
      return perform("开通长期管理",{op:"provision",config:device,replace});
    }
    const fingerprint = (await perform("读取设备指纹",{op:"probe"}))?.fingerprint;
    if (!fingerprint) return;
    const description = `${address.trim()}\n${prettyPin(fingerprint)}\n请核对播放器或主管理器上显示的完整证书指纹。确认来自目标设备后继续。`;
    if (method === "pair") {
      const values = await ask("核对指纹并配对",description+"\n配对成功后，本机将取代原主管理器。",[
        {key:"code",label:"8 位一次性配对码",type:"password",hint:"由播放器或原主管理器生成，5 分钟内有效。"},
      ],false,"确认指纹并配对");
      if (values) await perform("配对",{op:"pair", fingerprint, code:values.code.trim()});
    } else {
      const values = await ask("核对指纹并登录",description,[
        {key:"password",label:"固定管理密码",type:"password"},
        {key:"remember",label:"登录方式",value:"no",options:[
          {value:"no",label:"仅本次使用"},{value:"yes",label:"记住这台电脑（当前 Windows 用户）"},
        ]},
      ],false,"确认指纹并登录");
      if (!values) return;
      const remember = values.remember === "yes";
      const reply = await perform("密码登录",{op:"login",fingerprint,remember,password:values.password});
      if (remember && reply?.remembered === false) log("本机已保存主管理授权，此次密码登录只在本次会话有效。");
    }
  }

  const notice = error && <div className="pl-error" role="alert">{error}</div>;
  return <div className="pl pl-connect">
    <section className="panel pl-box">
      <h2><Wifi size={19}/>连接播放器</h2>
      <FieldRow label="广告机 IP 与管理端口">
        <input value={address} autoComplete="off" spellCheck={false}
          onKeyDown={e => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing && (method !== "provision" || adb)) void connect();
          }} list="player-addresses" placeholder="192.168.1.50:19876"
          onChange={e => {setAddress(e.target.value);clearError();}}/>
        <datalist id="player-addresses">{profiles.map(a => <option key={a} value={a}/>)}</datalist>
      </FieldRow>
      <div className="pl-tabs" role="group" aria-label="连接方式">{methods.map(([id,label]) => <button key={id} aria-pressed={method===id}
        onClick={() => {setMethod(id);clearError();}}>{label}</button>)}</div>
      <p>{method === "saved" ? "使用这台电脑已保存的授权连接，无需重复输入密码或配对码。"
        : method === "provision" ? `本机 ADB 目标为 ${adb || "尚未设置"}。请先确认设备已授权，且播放器正在运行。`
        : method === "pair" ? "在播放器的“局域网管理”或原主管理器上生成一次性配对码。本机将成为主管理器。"
        : "使用主管理器设置的固定密码。登录前将显示设备证书指纹，供您核对。"}</p>
      {notice}
      <div className="pl-actions">
        <Button kind="primary" onClick={() => void connect()} disabled={method==="provision" && !adb}>
          <ShieldCheck size={16}/>{method==="provision" ? "开通长期管理" : method==="saved" ? "连接节目库" : "读取指纹并连接"}</Button>
        {method==="provision" && <Button onClick={onDeviceSettings}>ADB 设置</Button>}
        {saved && <Button onClick={() => void disconnect(true)}>移除本机授权</Button>}
      </div>
      {!!profiles.length && <div className="pl-saved"><h3>已保存的广告机</h3>{profiles.map(a =>
        <button key={a} onClick={() => {setAddress(a);setMethod("saved");clearError();}}><Monitor size={15}/>{a}</button>)}</div>}
    </section>
    <section className="panel pl-box pl-guide">
      <h2><ListVideo size={19}/>首次连接</h2>
      <h3>没有 ADB 的广告机</h3><p>在新版播放器中打开“局域网管理”，启用端口并生成配对码。填写屏幕上的地址，选择“配对码”。</p>
      <h3>已有 ADB 授权</h3><p>选择“通过 ADB 开通”，可从电脑远程完成。已保存的主管理授权也可以在这里核对，平时连接无需 ADB。</p>
      <h3>多人管理</h3><p>主管理器可设置固定密码。其他电脑用地址和密码登录即可管理节目。</p>
      <p className="pl-note">仅在可信局域网或 VPN 中使用。请勿将管理端口直接暴露在公网。</p>
    </section>
  </div>;
}
