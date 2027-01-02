//! Serialize device work without involving the independently throttled preview.
use std::sync::{
    atomic::{AtomicBool, AtomicUsize, Ordering},
    Mutex,
};

static TASK_LOCK: Mutex<()> = Mutex::new(());
static TASK_ACTIVE: Mutex<bool> = Mutex::new(false);
static CANCEL_REQUESTED: AtomicBool = AtomicBool::new(false);
static COMMIT_DEPTH: AtomicUsize = AtomicUsize::new(0);

/// Tauri wraps each top-level device command here. Internal helper calls do not
/// acquire the mutex again, so a publication cannot interleave with file edits.
pub fn with_task<T>(task: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    let _lock = TASK_LOCK
        .lock()
        .map_err(|_| "设备任务锁不可用，请重新启动程序")?;
    let mut active = TASK_ACTIVE.lock().map_err(|_| "任务状态不可用")?;
    CANCEL_REQUESTED.store(false, Ordering::SeqCst);
    *active = true;
    drop(active);
    struct Active;
    impl Drop for Active {
        fn drop(&mut self) {
            if let Ok(mut active) = TASK_ACTIVE.lock() {
                *active = false;
                CANCEL_REQUESTED.store(false, Ordering::SeqCst);
            }
        }
    }
    let _active = Active;
    task()
}
pub fn cancel_current() -> Result<(), String> {
    let active = TASK_ACTIVE.lock().map_err(|_| "任务状态不可用")?;
    if !*active {
        return Err("当前没有可取消的任务，任务可能已经结束".into());
    }
    CANCEL_REQUESTED.store(true, Ordering::SeqCst);
    Ok(())
}
pub(super) fn take_cancel() -> bool {
    COMMIT_DEPTH.load(Ordering::SeqCst) == 0 && CANCEL_REQUESTED.swap(false, Ordering::SeqCst)
}
pub(crate) fn check_cancel() -> Result<(), String> {
    if take_cancel() {
        Err("设备任务已取消；未完成的暂存会清理，可重新执行".into())
    } else {
        Ok(())
    }
}
pub(super) struct CommitGuard;
impl CommitGuard {
    pub(super) fn new() -> Self {
        COMMIT_DEPTH.fetch_add(1, Ordering::SeqCst);
        Self
    }
}
impl Drop for CommitGuard {
    fn drop(&mut self) {
        COMMIT_DEPTH.fetch_sub(1, Ordering::SeqCst);
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cancellation_is_consumed_and_commit_defers_it() {
        with_task(|| {
            cancel_current()?;
            {
                let _commit = CommitGuard::new();
                assert!(!take_cancel());
            }
            assert!(check_cancel().is_err());
            assert!(check_cancel().is_ok());
            Ok(())
        })
        .unwrap();
        let _lock = TASK_LOCK.lock().unwrap();
        assert!(cancel_current().is_err());
    }
}
