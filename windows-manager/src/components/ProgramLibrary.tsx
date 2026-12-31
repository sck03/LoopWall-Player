import { useEffect, useRef, useState } from "react";
import {
  Archive, ArrowLeft, CalendarClock, CheckCircle2, Download, FileCode2,
  FolderOpen, HardDrive, KeyRound, ListVideo, Monitor, Play, RefreshCw,
  RotateCcw, Search, ShieldCheck, Trash2, Upload, Wifi,
} from "lucide-react";
import { call, desktop, savePath } from "../api";
import { basename, formatBytes, type Project } from "../types";
import {
  dateInput, defaultAddress, deliveryCopy, deviceClock, displayTime, programTitle, protection,
  temporaryBlock, visiblePrograms, type Library, type LibraryAction, type LibraryReply,
  type Program, type ProgramFile,
} from "../programs";
import type { Field } from "./FormDialog";
import { Button, FieldRow, IconButton } from "./ui";
import "./ProgramLibrary.css";

type Props = {
  visible: boolean;
  project: Project;
  run: <T>(label: string, fn: () => Promise<T>) => Promise<T | undefined>;
  log: (message: string, error?: boolean) => void;
  confirm: (title: string, description: string, danger?: boolean, submit?: string) => Promise<boolean>;
  ask: (title: string, description: string, fields?: Field[], danger?: boolean, submit?: string) =>
    Promise<Record<string, string> | null>;
  onDeviceSettings: () => void;
};

type Method = "saved" | "login" | "pair" | "provision";
const methods: [Method, string][] = [
  ["saved","已保存授权"], ["login","固定密码"], ["pair","配对码"], ["provision","通过 ADB 开通"],
];
const fields = {
  name: "节目名称", password: "固定管理密码",
  fingerprint: "请核对播放器或主管理器上显示的证书指纹。仅在确认来自目标设备后继续。",
};
const prettyPin = (value: string) => value.toUpperCase().match(/.{1,8}/g)?.join("  ") || "—";

function request(address: string, action: LibraryAction) {
  return call<LibraryReply>("manage_programs", { address, action });
}

export function ProgramLibrary({visible, project, run, log, ask, confirm, onDeviceSettings}: Props) {
  const [address, setAddress] = useState("");
  const [profiles, setProfiles] = useState<string[]>([]);
  const [method, setMethod] = useState<Method>("saved");
  const [library, setLibrary] = useState<Library>();
  const [receivedAt, setReceivedAt] = useState(0);
  const [pin, setPin] = useState("");
  const [search, setSearch] = useState("");
  const [hidden, setHidden] = useState(false);
  const [files, setFiles] = useState<{ program: Program; files: ProgramFile[] }>();
  const [error, setError] = useState("");
  const [settings, setSettings] = useState(false);
  const [clock, setClock] = useState(0);
  const busy = useRef(false);
  const initialized = useRef(false);
  const adb = project.device.address;
  const current = library?.programs.find(p => p.current);
  const target = library?.programs.find(p => p.returnTarget);
  const players = library ? visiblePrograms(library,hidden,search) : [];
  const saved = profiles.includes(address.trim());

  useEffect(() => {
    if (!visible || initialized.current || !desktop) return;
    initialized.current = true;
    request("",{op:"profiles"}).then(reply => {
      const known = reply.addresses || [];
      setProfiles(known);
      setAddress(previous => previous || known[0] || defaultAddress(adb));
      setMethod(known.length ? "saved" : adb ? "provision" : "login");
    }).catch(e => setError(String(e)));
  },[visible,adb]);

  useEffect(() => {
    if (!visible || !library?.returnAt) return;
    // A single refresh at the expected end. The schedule runs locally on Android.
    const remaining = library.returnAt - deviceClock(library, receivedAt, Date.now()).estimated;
    if (library.returnAt < library.deviceTime - 60_000) return;
    const delay = Math.min(Math.max(5000, remaining + 3500), 2_000_000_000);
    const timer = setTimeout(() => {
      if (!busy.current) setClock(Date.now());
    },delay);
    return () => clearTimeout(timer);
  },[visible,library,receivedAt]);

  useEffect(() => {
    if (clock && visible && library && !busy.current) void perform("核对定时切回",{op:"list"});
  },[clock]);

  function clearConnection() {
    setLibrary(undefined);
    setSettings(false);
    setFiles(undefined);
    setPin("");
    setError("");
    setHidden(false);
    setSearch("");
  }

  async function perform(label: string, action: LibraryAction, success?: string) {
    if (busy.current) return;
    const endpoint = address.trim();
    if (!endpoint) {
      setError("请填写广告机 IP 和管理端口");
      return;
    }
    busy.current = true;
    setError("");
    try {
      const reply = await run(label, async () => {
        try {
          return await request(endpoint, action);
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e));
          throw e;
        }
      });
      if (!reply) return;
      if (reply.addresses) setProfiles(reply.addresses);
      if (reply.library) {
        setReceivedAt(Date.now());
        setLibrary(reply.library);
        setAddress(endpoint);
        if (reply.fingerprint) setPin(reply.fingerprint);
        if (reply.remembered) setProfiles(old => [endpoint,...old.filter(a => a !== endpoint)]);
      }
      if (success) log(success);
      return reply;
    } finally {
      busy.current = false;
    }
  }

  async function connect() {
    if (method === "saved") return perform("连接播放器",{op:"list"});
    if (method === "provision") {
      const values = await ask("通过已授权的 ADB 开通",
        `将在 ${adb} 上启用播放器管理端口 ${address.trim()}。以后可直接连接，无需 ADB 或到屏幕前查看配对码。`,
        [{key:"replace",label:"已有主管理器时",value:"no",options:[
          {value:"no",label:"保留原授权，核对本机已保存的设备指纹"},
          {value:"yes",label:"重新授权给本机，原主管理器将失效"},
        ]}], false,"开通并连接");
      if (!values) return;
      const replace = values.replace === "yes";
      if (replace && !await confirm("替换主管理器",`确认替换 ${adb} 上原有的长期管理授权？固定密码保持不变。`,true,"替换授权")) return;
      return perform("开通长期管理",{op:"provision",config:project.device,replace});
    }
    const fingerprint = (await perform("读取设备指纹",{op:"probe"}))?.fingerprint;
    if (!fingerprint) return;
    const description = `${address.trim()}\n${prettyPin(fingerprint)}\n${fields.fingerprint}`;
    if (method === "pair") {
      const values = await ask("核对指纹并配对",description+"\n配对成功后，本机将取代原主管理器。",[
        {key:"code",label:"8 位一次性配对码",type:"password",hint:"由播放器或原主管理器生成，5 分钟内有效。"},
      ],false,"确认指纹并配对");
      if (values) await perform("配对",{op:"pair", fingerprint, code:values.code.trim()});
    } else {
      const values = await ask("核对指纹并登录",description,[
        {key:"password",label:fields.password,type:"password"},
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

  async function disconnect(permanent: boolean) {
    if (permanent && !await confirm("移除本机授权",`删除本机保存的 ${address} 登录信息。此操作不关闭设备端口，也不影响其他管理电脑。`,true,"移除授权")) return;
    if (await perform("断开连接",{op:"forget",permanent})) clearConnection();
  }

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

  async function play(p: Program, temporary = false, uploaded = false) {
    if (!library) return;
    let until = 0;
    if (temporary) {
      const original = target || current;
      if (!original || temporaryBlock(p,library)) return;
      const input = await ask("临时播放",`将播放“${p.name}”，到期自动切回“${programTitle(original)}”。电脑可以关闭，请保持播放器运行。`,[
        {key:"until",label:"切回时间（本机时区）",type:"datetime-local",value:dateInput(Date.now()+86400_000),
          hint:"时间按管理电脑所在时区填写，请核对广告机时钟。"},
      ],false,"开始临时播放");
      if (!input) return;
      until = new Date(input.until).getTime();
      const now = Date.now();
      if (!Number.isFinite(until) || until <= now || until <= deviceClock(library,receivedAt,now).estimated)
        return log("请填写未来的切回时间，并确认两端时钟",true);
    } else if (!uploaded && !await confirm("立即播放",`将 ${address} 切换到“${programTitle(p)}”。${library.returnAt ? "当前定时切回将取消。" : "原节目保留在设备上。"}`,false,"立即播放")) return;
    await perform("切换节目",{op:"play",id:p.id,until},until ? `已切换，将于 ${displayTime(until)} 自动恢复` : "播放器已确认切换入口");
  }

  async function upload() {
    const values = await ask("投送当前工程",`目标为 ${address}。每次都会保存独立副本，同名节目也会保留。网页目录将完整上传，在线链接仍需联网。`,[
      {key:"name",label:fields.name,value:project.name},
      {key:"after",label:"投送完成后",value:"store",options:[
        {value:"store",label:"仅入库，继续当前播放"},
        {value:"play",label:"立即播放，取消原定时切回"},
      ]},
    ],false,"开始投送");
    if (!values) return;
    const reply = await perform("投送节目",{op:"upload",project:deliveryCopy(project,values.name.trim())});
    if (!reply?.uploaded) return;
    setHidden(false);
    setSearch("");
    setFiles(undefined);
    const p = reply.library?.programs.find(item => item.id === reply.uploaded);
    if (p && values.after === "play") await play(p,false,true);
    else log("节目已入库，当前播放未改变");
  }

  async function remove(p: Program) {
    if (protection(p)) return;
    const result = await ask("移除节目",`${programTitle(p)}\n${p.managed ? "仅从列表移除后，仍能在“已移除”中恢复。" : "旧节目可能共用素材，仅允许从列表移除。"}`,
      p.managed ? [{key:"mode",label:"处理方式",value:"hide", options:[
        {value:"hide",label:"保留 SMIL 和素材，仅从列表移除"},
        {value:"purge",label:"永久删除此份 SMIL 及全部专属素材"},
      ]}] : [],false,"继续");
    if (result) await removeConfirmed(p,result.mode === "purge");
  }

  async function removeConfirmed(p: Program, purge: boolean) {
    if (protection(p) || (purge && !p.managed)) return;
    if (purge && !await confirm("永久删除节目及素材",`将从 ${address} 删除“${programTitle(p)}”的 ${p.count} 个文件（${formatBytes(p.bytes)}）。此操作无法撤销。`,true,"永久删除")) return;
    if (await perform("移除节目",{op:"remove",id:p.id,purge},purge ? "已删除本节目及专属文件" : "已从列表移除，文件保留")) setFiles(undefined);
  }

  async function download(item: ProgramFile) {
    if (!files) return;
    const name = basename(item.path).replace(/[<>:"|?*\x00-\x1f]/g,"_");
    const destination = await run("选择保存位置",() => savePath(name,name.split(".").pop() || "bin"));
    if (destination) await perform("下载节目文件",{op:"download",id:files.program.id,item,destination},"下载完成，文件校验一致");
  }

  const notice = error && <div className="pl-error" role="alert">{error}</div>;
  if (!library) return <div className="pl pl-connect">
    <section className="panel pl-box">
      <h2><Wifi size={19}/>连接播放器</h2>
      <FieldRow label="广告机 IP 与管理端口">
        <input value={address} list="player-addresses" placeholder="192.168.1.50:19876"
          onChange={e => {setAddress(e.target.value);setError("");}}/>
        <datalist id="player-addresses">{profiles.map(a => <option key={a} value={a}/>)}</datalist>
      </FieldRow>
      <div className="pl-tabs">{methods.map(([id,label]) => <button key={id} aria-pressed={method===id}
        onClick={() => {setMethod(id);setError("");}}>{label}</button>)}</div>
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
        <button key={a} onClick={() => {setAddress(a);setMethod("saved");setError("");}}><Monitor size={15}/>{a}</button>)}</div>}
    </section>
    <section className="panel pl-box pl-guide">
      <h2><ListVideo size={19}/>首次连接</h2>
      <h3>没有 ADB 的广告机</h3><p>在新版播放器中打开“局域网管理”，启用端口并生成配对码。填写屏幕上的地址，选择“配对码”。</p>
      <h3>已有 ADB 授权</h3><p>选择“通过 ADB 开通”，可从电脑远程完成。以后无需开启 ADB。</p>
      <h3>多人管理</h3><p>主管理器可设置固定密码。其他电脑用地址和密码登录即可管理节目。</p>
      <p className="pl-note">仅在可信局域网或 VPN 中使用。请勿将管理端口直接暴露在公网。</p>
    </section>
  </div>;

  return <div className="pl">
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
      <div className="pl-status">
        <div><CheckCircle2 size={17}/><strong>{current ? programTitle(current) : library.currentIndex || "尚未选择播放入口"}</strong></div>
        {library.returnAt > 0 && <div><CalendarClock size={17}/>{displayTime(library.returnAt)} 切回 {target?.name || "原节目"}
          <Button kind="small" onClick={async () => {
            if (await confirm("取消定时切回","取消后将继续播放当前节目。",false,"取消定时"))
              await perform("取消定时",{op:"cancelReturn"},"已取消定时切回");
          }}>取消定时</Button></div>}
      </div>
      {deviceClock(library,receivedAt,Date.now()).skewed && <div className="pl-error">上次获取的设备时间与电脑相差较大，设置定时前请刷新并核对时钟。</div>}
    </section>
    {notice}
    {files ? <section className="panel pl-box">
      <div className="pl-head"><h2><FolderOpen size={18}/>{programTitle(files.program)}</h2>
        <Button onClick={() => setFiles(undefined)}><ArrowLeft size={15}/>返回节目库</Button></div>
      <p>{files.program.index}</p>
      {!files.program.managed && <p>旧节目素材可能由多份 SMIL 共用，专用端口只提供入口文件。</p>}
      {files.files.map(f => <div className="pl-row" key={f.path}>
        <div><strong>{f.path}</strong><small>{formatBytes(f.size)} · SHA-256　{f.sha256}</small></div>
        <Button onClick={() => void download(f)}><Download size={15}/>下载</Button></div>)}
    </section> : <section className="panel pl-box pl-list">
      <div className="pl-head"><h2><ListVideo size={19}/>本机节目 <span className="pl-pill">{library.programs.length}</span></h2>
        <Button kind="primary" onClick={() => void upload()} disabled={project.smilMode!=="generated"}>
          <Upload size={16}/>投送当前工程</Button>
      </div>
      {project.smilMode!=="generated" && <p>原文保留模式请使用 ADB 投放，或先创建可视化副本并补齐本机素材。</p>}
      <div className="pl-head pl-filters">
        <div className="pl-tabs"><button aria-pressed={!hidden} onClick={() => setHidden(false)}>播放列表</button>
          <button aria-pressed={hidden} onClick={() => setHidden(true)}>已移除 · {library.programs.filter(p=>p.hidden).length}</button></div>
        <label><Search size={16}/><input value={search} aria-label="查找节目" placeholder="搜索名称或编号" onChange={e=>setSearch(e.target.value)}/></label>
      </div>
      {players.map(p => <div key={p.id} className={p.current ? "pl-row pl-active" : "pl-row"}>
        <div className="pl-summary">
          <div><strong title={p.index}>{p.name}</strong>
            {p.current && <span className="pl-pill">当前入口</span>}
            {p.returnTarget && <span className="pl-pill">定时切回</span>}
            {!p.managed && <span className="pl-tag">旧节目</span>}
            {!p.available && <span className="pl-tag">入口不可用</span>}</div>
          <small>{displayTime(p.createdAt)}　{p.managed ? `${p.count} 个文件 · ${formatBytes(p.bytes)} · ${p.id.slice(0,8)}` : "共享目录 · 仅显示 SMIL"}</small>
        </div>
        <div className="pl-actions">
          <Button kind="small" onClick={async () => {
            const reply = await perform("读取文件清单",{op:"files",id:p.id});
            if (reply?.files) setFiles({program:p,files:reply.files});
          }}><FileCode2 size={15}/>文件</Button>
          {hidden ? <>
            <Button kind="small" onClick={() => void perform("恢复节目",{op:"restore",id:p.id},"已恢复到播放列表")}><RotateCcw size={15}/>恢复</Button>
            {p.managed && <Button kind="danger small" disabled={!!protection(p)} onClick={() => void removeConfirmed(p,true)}><Trash2 size={15}/>永久删除</Button>}
          </> : <>
            <Button kind="small" onClick={() => void play(p)} disabled={!p.available || p.current}><Play size={14}/>立即播放</Button>
            <Button kind="small" title={temporaryBlock(p,library)} disabled={!!temporaryBlock(p,library)} onClick={() => void play(p,true)}><CalendarClock size={15}/>临时播放</Button>
            <IconButton title={protection(p) || "移除节目"} disabled={!!protection(p)} onClick={() => void remove(p)}><Archive size={17}/></IconButton>
          </>}
        </div>
      </div>)}
      {!players.length && <div className="pl-empty"><HardDrive size={26}/>{search ? "未找到匹配的节目" : hidden ? "没有已移除的节目" : "节目库为空，可投送当前工程"}</div>}
      <small>选择“临时播放”后由广告机负责切回。新投送的节目独立保存，移除时可选择是否同时删除专属文件。</small>
    </section>}
  </div>;
}
