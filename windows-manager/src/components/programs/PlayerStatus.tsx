import { useState } from "react";
import { CalendarClock, ListVideo, KeyRound, Monitor, RefreshCw } from "lucide-react";
import { deviceClock, displayTime, prettyPin, programTitle, type Library } from "../../programs";
import { formatBytes } from "../../types";
import { Button } from "../ui";
import type { LibraryHost, ProgramSession } from "./useProgramSession";

type Props = Pick<LibraryHost, "ask" | "confirm" | "log"> & {
  library: Library;
  session: Pick<ProgramSession, "address" | "saved" | "disconnect" | "perform" | "pin" | "receivedAt">;
};

export function PlayerStatus({ library, session, ask, confirm, log }: Props) {
  const {address, saved, disconnect, perform, pin, receivedAt} = session;
  const [settings, setSettings] = useState(false);
  const current = library.programs.find(p => p.current);
  const target = library.programs.find(p => p.returnTarget);

  async function setPassword() {
    const values = await ask("设置固定管理密码","其他电脑凭此密码可投送、播放和删除节目。修改后原密码立即失效。",[
      {key:"password",label:"新密码",type:"password",hint:"10 至 128 个字符，每台广告机使用不同的密码。"},
      {key:"repeat",label:"再次输入",type:"password"},
    ],false,"保存密码");
    if (!values) return;
    if (values.password !== values.repeat) return log("两次输入的密码不一致",true);
    await perform("设置密码",{op:"setPassword", password:values.password},"固定密码已启用");
  }

  async function invite() {
    if (!await confirm("转移主管理权","新电脑配对成功后，本机原主管理授权将失效。多台电脑共用时可改用固定密码。",false,"生成转移码")) return;
    const reply = await perform("生成转移码",{op:"invite"});
    if (reply?.code) await ask("一次性转移码",`${reply.code}\n5 分钟内有效。请在新电脑选择“配对码”，核对下面的指纹后输入。\n${prettyPin(pin)}`,[],false,"知道了");
  }

  return (
    <section className="panel pl-box pl-device">
      <div className="pl-head"><div><h2><Monitor size={19}/>{address}<span className="pl-pill">{library.primary ? "主管理器" : "密码登录"}</span></h2>
        <small>可用空间 {formatBytes(library.freeBytes)}　上次刷新时的设备时间 {displayTime(library.deviceTime)}</small></div>
        <div className="pl-actions">
          <Button onClick={() => void perform("刷新节目库",{op:"list"})}><RefreshCw size={15}/>刷新</Button>
          <Button onClick={() => setSettings(!settings)}><KeyRound size={15}/>授权管理</Button>
          <Button onClick={() => void disconnect(false)}>断开</Button>
        </div>
      </div>
      {settings && <div className="pl-settings">
        <p>设备证书 SHA-256　<code>{prettyPin(pin)}</code></p>
        <p>固定密码{library.passwordEnabled ? "已启用" : "未启用"}。{!library.primary && "仅主管理器可以修改密码和转移管理权。"}</p>
        <div className="pl-actions">
          {library.primary && <>
            <Button onClick={() => void setPassword()}>{library.passwordEnabled ? "修改固定密码" : "设置固定密码"}</Button>
            {library.passwordEnabled && <Button onClick={async () => {
              if (await confirm("停用固定密码","所有依赖该密码的管理电脑将无法继续连接。",true,"停用密码"))
                await perform("停用密码",{op:"disablePassword"},"已停用密码");
            }}>停用密码</Button>}
            <Button onClick={() => void invite()}>转移主管理权</Button>
          </>}
          {saved && <Button onClick={() => void disconnect(true)}>移除本机授权</Button>}
        </div>
      </div>}
      <div className="pl-status" aria-live="polite">
        <div><ListVideo size={17}/><span>当前播放入口</span><strong>{current ? programTitle(current) : library.currentIndex || "尚未选择播放入口"}</strong></div>
        {library.returnAt > 0 && <div><CalendarClock size={17}/>{displayTime(library.returnAt)} 切回 {target?.name || "原节目"}
          <Button kind="small" onClick={async () => {
            if (await confirm("取消定时切回","取消后将继续播放当前节目。",false,"取消定时"))
              await perform("取消定时",{op:"cancelReturn"},"已取消定时切回");
          }}>取消定时</Button></div>}
      </div>
      {deviceClock(library,receivedAt,Date.now()).skewed && <div className="pl-error" role="status">上次获取的设备时间与电脑相差较大，设置定时前请刷新并核对时钟。</div>}
    </section>
  );
}
