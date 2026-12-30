/*
 garlic-player: SMIL Player for Digital Signage
 Copyright (C) 2026 Nikolaos Sagiadinos <garlic@saghiadinos.de>
 This file is part of the GarlicSignage source code

 This program is free software: you can redistribute it and/or modify
 it under the terms of the GNU Affero General Public License, version 3,
 as published by the Free Software Foundation.

 This program is distributed in the hope that it will be useful,
 but WITHOUT ANY WARRANTY; without even the implied warranty of
 MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 GNU Affero General Public License for more details.

 You should have received a copy of the GNU Affero General Public License
 along with this program.  If not, see <http://www.gnu.org/licenses/>.
*/
#include "paths.hpp"
#include "player_window.hpp"
#include "supervisor_client.hpp"
#include "web_view.hpp"
#ifdef PLAYER_SDL_WITH_MPV
    #include "mpv_media.hpp"
#endif

#include "common/clock.hpp"
#include "common/std_file_system.hpp"
#include "configuration/configuration.hpp"
#include "downloader/curl_transport.hpp"
#include "player_runtime/threaded_runtime.hpp"

#include <SDL3/SDL.h>
#include <SDL3/SDL_main.h>
#include <SDL3_ttf/SDL_ttf.h>

#include <charconv>
#include <filesystem>
#include <future>
#include <iostream>
#include <map>
#include <memory>
#include <random>
#include <string>
#include <vector>

namespace
{
    constexpr const char *usage = R"(LoopWall Player · 基于 Garlic Player 2.x · AGPLv3
用法：garlic-player [选项] [SMIL_INDEX]

  SMIL_INDEX                    SMIL 入口地址或路径；留空时使用已保存的内容地址

  -c, --config <config>         config.xml 路径，每次启动时应用（例如由启动器传入）
  -m, --windows-mode <mode>     fullscreen 全屏、bigscreen 跨屏或 windowed 窗口（默认）
  -z, --windows-size <size>     窗口尺寸，默认 980x540
  -s, --screen-select <screen>  启动屏幕编号，默认 0
      --supervisor <endpoint>   设备守护进程地址（garlic-daemon：Unix socket）
      --video-quality <quality> auto（默认，树莓派为 low，其余为 normal）、low、normal 或 high
  -h, --help                    显示帮助
  -v, --version                 显示版本
)";

    /// The options of the legacy player: "-m windowed", "--windows-mode windowed", "--windows-mode=windowed"
    struct Options
    {
            std::map<std::string, std::string> values;
            std::vector<std::string>           positional;
            bool                               help    = false;
            bool                               version = false;
    };

    std::optional<Options> parse(int argc, char *argv[])
    {
        const std::map<std::string, std::string> names{
            {"-c", "config"},        {"--config", "config"},          {"-m", "windows-mode"},
            {"--windows-mode", "windows-mode"}, {"-z", "windows-size"}, {"--windows-size", "windows-size"},
            {"-s", "screen-select"}, {"--screen-select", "screen-select"}, {"--supervisor", "supervisor"},
            {"--video-quality", "video-quality"},
        };
        Options options;
        for (int i = 1; i < argc; ++i)
        {
            std::string arg = argv[i];
            if (arg == "-h" || arg == "--help")
                options.help = true;
            else if (arg == "-v" || arg == "--version")
                options.version = true;
            else if (arg.starts_with('-'))
            {
                std::string value;
                bool        inline_value = false;
                if (auto equal = arg.find('='); equal != std::string::npos)
                {
                    value        = arg.substr(equal + 1);
                    arg          = arg.substr(0, equal);
                    inline_value = true;
                }
                auto name = names.find(arg);
                if (name == names.end())
                {
                    std::cerr << "未知选项：" << arg << "\n";
                    return std::nullopt;
                }
                if (!inline_value)
                {
                    if (i + 1 >= argc)
                    {
                        std::cerr << "选项缺少参数：" << arg << "\n";
                        return std::nullopt;
                    }
                    value = argv[++i];
                }
                options.values[name->second] = value;
            }
            else
                options.positional.push_back(arg);
        }
        return options;
    }

    std::string value(const Options &options, const std::string &name, const std::string &fallback = {})
    {
        auto found = options.values.find(name);
        return found == options.values.end() ? fallback : found->second;
    }

    int number(const std::string &text, int fallback)
    {
        int result        = 0;
        auto [end, error] = std::from_chars(text.data(), text.data() + text.size(), result);
        return error == std::errc{} ? result : fallback;
    }

    /// The places of the Qt players and garlic-lib, so an existing player keeps its settings, cache and logs.
    garlic::core::PlayerRuntimeConfig runtimeConfig(const std::string &index_uri, const std::string &configuration_file)
    {
        player::Paths                     paths = player::standardPaths();
        garlic::core::PlayerRuntimeConfig config;
        config.ini_path  = paths.ini_file;
        config.cache_dir = paths.cache_dir;
        config.log_dir   = paths.log_dir;
        config.version   = PLAYER_VERSION;
        config.index_uri = index_uri;
        if (!configuration_file.empty())
            config.configuration_file = std::filesystem::absolute(configuration_file).string();
        config.random_seed = std::random_device{}();
        config.max_videos  = 4;
        return config;
    }

    /// Base font path; SdlCanvas prefers a bundled or system CJK font after checking its glyphs.
    std::string fontFile()
    {
        const char *base = SDL_GetBasePath();
        return std::string(base != nullptr ? base : "") + "fonts/DejaVuSans.ttf";
    }
}

int main(int argc, char *argv[])
{
    // the helper processes of the web engine (renderer, GPU …) start this program again: they end here
    if (int helper = player::runWebHelperProcess(argc, argv); helper >= 0)
        return helper;

    auto options = parse(argc, argv);
    if (!options)
    {
        std::cerr << usage;
        return 1;
    }
    if (options->help)
    {
        std::cout << usage;
        return 0;
    }
    if (options->version)
    {
        std::cout << "LoopWall Player (Garlic Player 2.x) " << PLAYER_VERSION << "\n";
        return 0;
    }

    std::string index_uri;
    if (!options->positional.empty())
    {
        auto valid = garlic::core::configuration::Configuration::validateIndexUri(options->positional.front());
        if (!valid)
        {
            std::cerr << "内容地址无效：" << valid.error() << "\n";
            return 1;
        }
        index_uri = *valid;
    }

    player::WindowMode mode = player::WindowMode::Windowed;
    std::string        mode_name = value(*options, "windows-mode", "windowed");
    if (mode_name == "fullscreen")
        mode = player::WindowMode::Fullscreen;
    else if (mode_name == "bigscreen")
        mode = player::WindowMode::Bigscreen;
    std::string size   = value(*options, "windows-size", "980x540");
    int         width  = number(size.substr(0, size.find('x')), 0);
    int         height = size.find('x') == std::string::npos ? 0 : number(size.substr(size.find('x') + 1), 0);
    if (width <= 0 || height <= 0)
    {
        width  = 980;
        height = 540;
    }
    std::string quality = value(*options, "video-quality", "auto");
    if (quality != "auto" && quality != "low" && quality != "normal" && quality != "high")
    {
        std::cerr << "未知视频质量：" << quality << "\n" << usage;
        return 1;
    }
#ifdef PLAYER_SDL_WITH_MPV
    player::setVideoQuality(quality == "low"      ? player::VideoQuality::Low
                            : quality == "normal" ? player::VideoQuality::Normal
                            : quality == "high"   ? player::VideoQuality::High
                                                  : player::VideoQuality::Auto);
#endif

    player::prepareWebViews();
    SDL_SetHint(SDL_HINT_TOUCH_MOUSE_EVENTS, "0"); // touches come as touches, not a second time as mouse clicks
    SDL_SetHint(SDL_HINT_VIDEO_ALLOW_SCREENSAVER, "0");
    if (!SDL_Init(SDL_INIT_VIDEO | SDL_INIT_EVENTS) || !TTF_Init())
    {
        std::cerr << "garlic-player cannot start SDL: " << SDL_GetError() << "\n";
        std::string message = std::string("无法启动播放器显示或文字组件。诊断信息：") + SDL_GetError();
        SDL_ShowSimpleMessageBox(SDL_MESSAGEBOX_ERROR, "LoopWall Player 启动失败", message.c_str(), nullptr);
        return 1;
    }
    std::uint32_t wake_event = SDL_RegisterEvents(1);

    int exit_code = 1;
    {
        // supervisor protocol (src/core/docs/supervisor_protocol.md): hello before the core starts, its uuid is a
        // start value; without answer the player starts anyway and the client keeps trying
        auto                                      config = runtimeConfig(index_uri, value(*options, "config"));
        std::unique_ptr<player::SupervisorClient> supervisor;
        if (options->values.contains("supervisor"))
        {
            supervisor = std::make_unique<player::SupervisorClient>(value(*options, "supervisor"), PLAYER_VERSION);
            supervisor->start(std::chrono::seconds(3));
            config.supervisor = supervisor.get();
            supervisor->seed(config);
        }

        garlic::core::common::StdFileSystem     fs;
        garlic::core::common::SystemClock       clock;
        garlic::core::downloader::CurlTransport http;
        garlic::core::ThreadedRuntime           runtime(fs, clock, http, config,
                                                        [wake_event]
                                                        {
                                                            // core thread: into the UI thread
                                                            SDL_Event wake{};
                                                            wake.type = wake_event;
                                                            SDL_PushEvent(&wake);
                                                        });

        player::PlayerWindow window(runtime, wake_event);
        if (auto opened = window.open(mode, width, height, number(value(*options, "screen-select", "0"), 0), fontFile());
            !opened)
        {
            std::cerr << "garlic-player cannot start: " << opened.error() << "\n";
            SDL_ShowSimpleMessageBox(SDL_MESSAGEBOX_ERROR, "LoopWall Player 启动失败", opened.error().c_str(), nullptr);
            TTF_Quit();
            SDL_Quit();
            return 1;
        }
        if (auto started = runtime.start(); !started)
        {
            std::cerr << "garlic-player cannot start: " << started.error() << "\n";
            std::string message = "无法启动播放引擎。诊断信息：" + started.error();
            SDL_ShowSimpleMessageBox(SDL_MESSAGEBOX_ERROR, "LoopWall Player 启动失败", message.c_str(), nullptr);
            TTF_Quit();
            SDL_Quit();
            return 1;
        }

        // without an index nothing can be played: the settings dialog first, cancelled ends the player (garlic-lib);
        // not when the supervisor gives the content URL or has locked the player
        std::promise<std::string> stored_uri;
        runtime.post(
            [&](garlic::core::PlayerRuntimeApi &r)
            {
                if (supervisor && supervisor->ready())
                    player::SupervisorClient::applyStartValues(r, supervisor->hello());
                stored_uri.set_value(r.configuration().indexUri());
            });
        bool without_index = stored_uri.get_future().get().empty();
        bool locked        = supervisor && supervisor->locked();

        if (supervisor)
        {
            window.setLocked(locked);
            window.setScreenControl(supervisor.get());
            window.setDeviceControl(supervisor.get());
            supervisor->setCoreProbe([&runtime](std::function<void()> done)
                                     { runtime.post([done](garlic::core::PlayerRuntimeApi &) { done(); }); });
            supervisor->setHandlers({
                .locked_changed          = [&window](bool now_locked) { window.setLocked(now_locked); },
                .configuration_requested = [&window](const std::string &path) { window.applyConfiguration(path); },
                .index_requested         = [&window](const std::string &uri) { window.playIndex(uri); },
                .quit_requested =
                    [&]
                    {
                        supervisor->closing("quit");
                        window.quitFromSupervisor();
                    },
            });
            window.setPoll([&supervisor] { supervisor->poll(); });
            window.setOnQuit([&supervisor] { supervisor->closing("user"); });
        }
        if (without_index && !locked)
            window.requireSettings();

        exit_code = window.run();
        runtime.stop(); // before the window goes: no wake may reach it any more
    }
    player::shutdownWebViews(); // after the last web page went with the window
    TTF_Quit();
    SDL_Quit();
    return exit_code;
}
