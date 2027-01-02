fn main() {
    // generate_context! embeds Vite output when the application crate compiles.
    if cfg!(feature = "custom-protocol") {
        println!("cargo:rerun-if-changed=../dist");
    }

    // Register custom commands in the ACL so remote preview frames cannot invoke
    // native commands merely because they live in the main editor window.
    let attributes =
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
            "compile_smil",
            "import_smil",
            "validate_smil",
            "read_text",
            "write_text",
            "save_project",
            "load_project",
            "inspect_asset",
            "missing_sources",
            "extract_zip",
            "preview_url",
            "open_external",
            "get_settings",
            "save_settings",
            "get_storage_info",
            "connect_device",
            "list_directory",
            "directory_usage",
            "list_backups",
            "remove_backups",
            "create_directory",
            "move_remote",
            "delete_remote",
            "upload_path",
            "download_path",
            "deploy_project",
            "apply_player",
            "cancel_task",
            "list_android_releases",
            "download_android_asset",
            "inspect_apk",
            "get_app_status",
            "install_apk",
            "attempt_device_owner",
            "set_launcher_home",
            "control_launcher",
            "manage_programs",
            "remove_test_owner",
        ]));
    tauri_build::try_build(attributes).expect("Tauri build failed");
}
