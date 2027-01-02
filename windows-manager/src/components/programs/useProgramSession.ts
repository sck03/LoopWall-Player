import { useEffect, useEffectEvent, useRef, useState } from "react";
import { desktop, requestLibrary } from "../../api";
import { defaultAddress, returnRefreshDelay, type Library, type LibraryAction } from "../../programs";
import type { Field } from "../FormDialog";

export type LibraryHost = {
  run: <T>(label: string, fn: () => Promise<T>) => Promise<T | undefined>;
  log: (message: string, error?: boolean) => void;
  confirm: (title: string, description: string, danger?: boolean, submit?: string) => Promise<boolean>;
  ask: (
    title: string,
    description: string,
    fields?: Field[],
    danger?: boolean,
    submit?: string,
  ) => Promise<Record<string, string> | null>;
};

type SessionOptions = Pick<LibraryHost, "run" | "log" | "confirm"> & {
  visible: boolean;
  adb: string;
};

export function useProgramSession({ visible, adb, run, log, confirm }: SessionOptions) {
  const [address, setAddress] = useState("");
  const [profiles, setProfiles] = useState<string[]>([]);
  const [library, setLibrary] = useState<Library>();
  const [receivedAt, setReceivedAt] = useState(0);
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [operationBusy, setOperationBusy] = useState(false);
  const [mutation, setMutation] = useState(0);
  const busy = useRef(false);
  const initialized = useRef(false);
  const saved = profiles.includes(address.trim());

  useEffect(() => {
    if (!visible || initialized.current || !desktop) return;
    initialized.current = true;
    requestLibrary("", { op: "profiles" })
      .then((reply) => {
        const known = reply.addresses || [];
        setProfiles(known);
        setAddress((previous) => previous || known[0] || defaultAddress(adb));
      })
      .catch((e) => setError(String(e)));
  }, [visible, adb]);

  // Android owns the timer. The UI only refreshes the snapshot after the expected return.
  const refresh = useEffectEvent(() => perform("核对定时切回", { op: "list" }));
  useEffect(() => {
    if (!visible || !library?.returnAt) return;
    let timer: ReturnType<typeof setTimeout>;
    function schedule() {
      if (!library) return;
      const delay = returnRefreshDelay(library, receivedAt, Date.now());
      if (delay === undefined) return;
      if (delay === 0 && !busy.current) {
        void refresh();
        return;
      }
      timer = setTimeout(schedule, delay || 1500);
    }
    schedule();
    return () => clearTimeout(timer);
  }, [visible, library, receivedAt]);

  async function perform(label: string, action: LibraryAction, success?: string) {
    if (busy.current) return;
    const endpoint = address.trim();
    if (!endpoint) {
      setError("请填写广告机 IP 和管理端口");
      return;
    }
    busy.current = true;
    setOperationBusy(true);
    setError("");
    try {
      const reply = await run(label, async () => {
        try {
          return await requestLibrary(endpoint, action);
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e));
          throw e;
        }
      });
      if (!reply) return;
      if (!["profiles", "probe", "list", "files", "download", "preview", "check"].includes(action.op))
        setMutation((value) => value + 1);
      if (reply.addresses) setProfiles(reply.addresses);
      if (reply.library) {
        setReceivedAt(Date.now());
        setLibrary(reply.library);
        setAddress(endpoint);
        if (reply.fingerprint) setPin(reply.fingerprint);
        if (reply.remembered) setProfiles((old) => [endpoint, ...old.filter((a) => a !== endpoint)]);
      }
      if (success) log(success);
      return reply;
    } finally {
      busy.current = false;
      setOperationBusy(false);
    }
  }

  async function disconnect(permanent: boolean) {
    if (
      permanent &&
      !(await confirm(
        "移除本机授权",
        `删除本机保存的 ${address} 登录信息。此操作不关闭设备端口，也不影响其他管理电脑。`,
        true,
        "移除授权",
      ))
    )
      return;
    if (await perform("断开连接", { op: "forget", permanent })) {
      setLibrary(undefined);
      setPin("");
      setError("");
    }
  }

  return {
    address,
    setAddress,
    profiles,
    saved,
    library,
    receivedAt,
    pin,
    perform,
    operationBusy,
    mutation,
    disconnect,
    error,
    clearError: () => setError(""),
  };
}

export type ProgramSession = ReturnType<typeof useProgramSession>;
