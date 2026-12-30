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
#include "dialogs.hpp"

#include "ui/look.hpp"

#include <algorithm>
#include <charconv>
#include <cstdio>

namespace player
{
    using garlic::core::DebugInfo;
    using garlic::core::PlayerRuntimeApi;
    using garlic::core::PlayerSettings;

    namespace
    {
        constexpr float margin     = 20.0F;
        constexpr float row_height = 40.0F;
        constexpr float label_width = 150.0F;
        constexpr float button_width = 140.0F;

        std::string trimmed(const std::string &text)
        {
            auto first = text.find_first_not_of(" \t\r\n");
            if (first == std::string::npos)
                return {};
            return text.substr(first, text.find_last_not_of(" \t\r\n") - first + 1);
        }

        /// Like QLocale::formattedDataSize: "1.5 GiB"
        std::string bytes(std::uint64_t value)
        {
            const char *units[] = {"字节", "KiB", "MiB", "GiB", "TiB"};
            double      size    = static_cast<double>(value);
            int         unit    = 0;
            while (size >= 1024 && unit < 4)
            {
                size /= 1024;
                ++unit;
            }
            char text[32];
            if (unit == 0)
                std::snprintf(text, sizeof(text), "%llu 字节", static_cast<unsigned long long>(value));
            else
                std::snprintf(text, sizeof(text), "%.2f %s", size, units[unit]);
            return text;
        }

        /// "2d 3h 15m", "3h 15m", "15m"; "-" if the core does not know it
        std::string duration(const std::optional<std::chrono::seconds> &value)
        {
            if (!value)
                return "-";
            long long minutes = value->count() / 60;
            long long days    = minutes / (24 * 60);
            long long hours   = minutes / 60 % 24;
            std::string text  = std::to_string(minutes % 60) + "分钟";
            if (days > 0 || hours > 0)
                text = std::to_string(hours) + "小时 " + text;
            if (days > 0)
                text = std::to_string(days) + "天 " + text;
            return text;
        }

        /// "58 °C", "-" if there is no sensor
        std::string celsius(const std::optional<int> &value)
        {
            return value ? std::to_string(*value) + " °C" : "-";
        }

        /// "400 MiB free of 1 GiB", "-" if the core does not know it
        std::string freeOf(const std::optional<std::uint64_t> &free, const std::optional<std::uint64_t> &total)
        {
            if (!free || !total)
                return "-";
            return "可用 " + bytes(*free) + " / 共 " + bytes(*total);
        }

        std::string settingsError(const std::string &detail)
        {
            if (detail == "A content-url is necessary")
                return "请填写内容地址。";
            if (detail.starts_with("Url scheme is not valid!"))
                return "内容地址格式无效，请使用 https://、http:// 或 file:// 地址。";
            if (detail.starts_with("Relative path to SMIL-Index is not allowed!"))
                return "请使用 SMIL 的绝对路径或完整的 http://、https://、file:// 地址。";
            if (detail == "invalid port")
                return "端口无效，请输入 1–65535 之间的数字。";
            return "无法保存设置，请检查端口是否占用及配置文件权限。诊断信息：" + detail;
        }
    }

    // ------------------------------------------------------------------ Dialog

    ui::Rect Dialog::panel(const ui::Rect &window, float width, float height)
    {
        width  = std::min(width, window.width - 2 * margin);
        height = std::min(height, window.height - 2 * margin);
        return {window.x + (window.width - width) / 2, window.y + (window.height - height) / 2, width, height};
    }

    void Dialog::drawPanel(ui::Canvas &canvas, const ui::Rect &area, const std::string &title)
    {
        // slightly transparent: outline and body lie over each other, two times 156 give about 85 % cover
        auto translucent = [](ui::Color color)
        {
            color.alpha = 156;
            return color;
        };
        canvas.fillRoundedRect(area, 8.0F, translucent(ui::look::outline), translucent(ui::look::outline));
        canvas.fillRoundedRect(area.inset(1.0F), 7.0F, translucent(ui::look::dialog_top),
                               translucent(ui::look::dialog_bottom));
        canvas.text({area.x + margin, area.y + margin}, title, ui::look::text);
    }

    // ------------------------------------------------------------------ SettingsDialog

    SettingsDialog::SettingsDialog(garlic::core::ThreadedRuntime &r) : runtime(r)
    {
        index_uri.setPlaceholder("例如：https://example.com/index.smil");
        httpd_port.setDigitsOnly(true);
        ok.setHighlighted(true);
        for (ui::Widget *widget : std::initializer_list<ui::Widget *>{&player_name, &index_uri, &httpd_enabled,
                                                                      &httpd_port, &ok, &cancel})
            router.add(*widget);

        auto current = ask<PlayerSettings>(runtime, [](PlayerRuntimeApi &api) { return api.playerSettings(); });
        player_name.setText(current.player_name);
        index_uri.setText(current.index_uri);
        httpd_enabled.setChecked(current.httpd_enabled);
        httpd_port.setText(std::to_string(current.httpd_port));
        httpd_port.setEnabled(current.httpd_enabled);
        auto editable = fields();
        if (!editable.empty())
            focus(editable.front());
    }

    std::vector<ui::TextField *> SettingsDialog::fields()
    {
        std::vector<ui::TextField *> list;
        for (ui::TextField *field : {&player_name, &index_uri, &httpd_port})
            if (field->isEnabled())
                list.push_back(field);
        return list;
    }

    void SettingsDialog::focus(ui::TextField *field)
    {
        for (ui::TextField *each : {&player_name, &index_uri, &httpd_port})
            each->setFocused(each == field);
    }

    void SettingsDialog::layout(const ui::Rect &window)
    {
        float error_rows = error.empty() ? 0 : 1;
        area             = panel(window, 640, margin * 3 + row_height * (6 + error_rows));
        float x          = area.x + margin + label_width;
        float width      = area.width - 2 * margin - label_width;
        float y          = area.y + margin + row_height * (1 + error_rows);
        for (ui::Widget *widget : std::initializer_list<ui::Widget *>{&player_name, &index_uri, &httpd_enabled, &httpd_port})
        {
            widget->setBounds({x, y + 2, width, row_height - 6});
            y += row_height;
        }
        float bottom = area.y + area.height - margin - row_height;
        cancel.setBounds({area.x + area.width - margin - button_width, bottom, button_width, row_height});
        ok.setBounds({area.x + area.width - 2 * margin - 2 * button_width, bottom, button_width, row_height});
    }

    void SettingsDialog::draw(ui::Canvas &canvas) const
    {
        drawPanel(canvas, area, "LoopWall Player 设置");
        float y = area.y + margin + row_height;
        if (!error.empty())
        {
            canvas.textElided({area.x + margin, y}, error, ui::look::error, area.width - 2 * margin);
            y += row_height;
        }
        for (const char *label : {"播放器名称", "内容地址", "HTTP 服务", "端口"})
        {
            canvas.text({area.x + margin, y + (row_height - canvas.textHeight()) / 2}, label, ui::look::text);
            y += row_height;
        }
        for (const ui::Widget *widget : std::initializer_list<const ui::Widget *>{&player_name, &index_uri,
                                                                                  &httpd_enabled, &httpd_port, &ok,
                                                                                  &cancel})
            widget->draw(canvas);
    }

    void SettingsDialog::pointer(const ui::PointerEvent &event)
    {
        router.handle(event);
        for (ui::TextField *field : {&player_name, &index_uri, &httpd_port})
            if (field->takeFocusRequest())
                focus(field);
        if (httpd_enabled.takeToggled())
        {
            httpd_port.setEnabled(httpd_enabled.checked());
            if (!httpd_enabled.checked())
                httpd_port.setFocused(false);
        }
        if (ok.takePress())
            accept();
        if (cancel.takePress())
            state = Result::Rejected;
    }

    std::string SettingsDialog::selectedText() const
    {
        for (const ui::TextField *field : {&player_name, &index_uri, &httpd_port})
            if (field->focused())
                return field->selectedText();
        return {};
    }

    void SettingsDialog::input(const ui::KeyboardInput &input)
    {
        if (const auto *key = std::get_if<ui::EditKey>(&input))
        {
            if (*key == ui::EditKey::Enter)
                return accept();
            if (*key == ui::EditKey::Escape)
            {
                state = Result::Rejected;
                return;
            }
            if (*key == ui::EditKey::Tab || *key == ui::EditKey::BackTab)
            {
                auto list = fields();
                if (list.empty())
                    return;
                auto current = std::ranges::find_if(list, [](ui::TextField *field) { return field->focused(); });
                std::size_t index = current == list.end() ? 0 : static_cast<std::size_t>(current - list.begin());
                index = *key == ui::EditKey::Tab ? (index + 1) % list.size() : (index + list.size() - 1) % list.size();
                focus(list[index]);
                return;
            }
        }
        for (ui::TextField *field : {&player_name, &index_uri, &httpd_port})
            field->input(input);
    }

    /// Closes only when the core has stored the settings; otherwise its error text is shown (garlic-lib).
    void SettingsDialog::accept()
    {
        unsigned port_number = 0;
        std::string port     = httpd_port.text();
        std::from_chars(port.data(), port.data() + port.size(), port_number);
        PlayerSettings next{trimmed(player_name.text()), trimmed(index_uri.text()), httpd_enabled.checked(),
                            static_cast<std::uint16_t>(std::clamp(port_number, 1U, 65535U))};
        auto changed = ask<std::expected<void, std::string>>(
            runtime, [next](PlayerRuntimeApi &api) { return api.changePlayerSettings(next); });
        if (!changed)
        {
            error = settingsError(changed.error());
            return;
        }
        state = Result::Accepted;
    }

    // ------------------------------------------------------------------ DebugDialog

    DebugDialog::DebugDialog(garlic::core::ThreadedRuntime &r, Playing p) : runtime(r), playing(std::move(p))
    {
        close.setHighlighted(true);
        router.add(close);
        refresh();
    }

    void DebugDialog::refresh()
    {
        DebugInfo info = ask<DebugInfo>(runtime, [](PlayerRuntimeApi &api) { return api.debugInfo(); });
        version        = info.version;
        rows           = {
            {"播放器版本", version.empty() ? "-" : version},
            {"上游原作者", "Nikolaos Sagiadinos / GarlicSignage"},
            {"项目源码", "https://github.com/sck03/LoopWall-Player"},
            {"播放列表", info.index_title.empty() ? "-" : info.index_title},
            {"用户代理", info.user_agent},
            {"缓存磁盘", freeOf(info.disk_free, info.disk_total)},
            {"系统内存", freeOf(info.memory_free, info.memory_total)},
            {"播放器内存", info.memory_used == 0 ? "-"
                                                    : bytes(info.memory_used) + "，峰值 " + bytes(info.memory_max) +
                                                          "，时间 " + info.memory_max_time},
            {"线程数", info.threads == 0 ? "-"
                                          : std::to_string(info.threads) + "，峰值 " + std::to_string(info.threads_max)},
            {"CPU", "播放器 " +
                        (!info.cpu ? std::string("-")
                                   : std::to_string(*info.cpu) + " %" +
                                         (info.cpu_max ? "，峰值 " + std::to_string(*info.cpu_max) + " %，时间 " +
                                                             info.cpu_max_time + "（5 分钟）"
                                                       : "")) +
                        " · 系统 " + (info.cpu_system ? std::to_string(*info.cpu_system) + " %" : "-")},
            {"温度", "CPU " + celsius(info.temperature_cpu) + " · RAM " + celsius(info.temperature_ram) +
                                " · SSD " + celsius(info.temperature_ssd) + " · 降频" +
                                (info.throttling ? "" : " -")},
            {"运行时间", "播放器 " + duration(info.uptime_player) + " · 系统 " + duration(info.uptime_system)},
        };
        throttling = info.throttling;
        // the running downloads: the name left (cut), "42 %  136.0 / 323.0 MiB" right; then how many wait
        auto mib = [](std::uint64_t value)
        {
            char text[32];
            std::snprintf(text, sizeof(text), "%.1f", static_cast<double>(value) / (1024.0 * 1024.0));
            return std::string(text);
        };
        loading.clear();
        for (const auto &download : info.downloads)
            loading.emplace_back(download.name,
                                 download.total == 0
                                     ? mib(download.received) + " MiB"
                                     : std::to_string(download.received * 100 / download.total) + " %  " +
                                           mib(download.received) + " / " + mib(download.total) + " MiB");
        if (info.downloads_waiting > 0)
            loading.emplace_back("另有 " + std::to_string(info.downloads_waiting) + " 项等待下载", "");
        media = playing ? playing() : std::vector<std::string>();
    }

    void DebugDialog::layout(const ui::Rect &window)
    {
        float lines = static_cast<float>(rows.size() + std::max<std::size_t>(loading.size(), 1) +
                                         std::max<std::size_t>(media.size(), 1));
        area        = panel(window, 760, margin * 3 + row_height * (2 + lines * 0.75F));
        float bottom = area.y + area.height - margin - row_height;
        close.setBounds({area.x + (area.width - button_width) / 2, bottom, button_width, row_height}); // centered
        float content_height = lines * row_height * 0.75F;
        float visible_height = std::max(0.0F, bottom - (area.y + margin + row_height) - 8.0F);
        scroll_limit         = std::max(0.0F, content_height - visible_height);
        scroll_offset        = std::clamp(scroll_offset, 0.0F, scroll_limit);
    }

    void DebugDialog::scroll(float lines)
    {
        scroll_offset = std::clamp(scroll_offset + lines * row_height * 0.75F, 0.0F, scroll_limit);
    }

    void DebugDialog::draw(ui::Canvas &canvas) const
    {
        drawPanel(canvas, area, "LoopWall Player · 基于 Garlic Player 2.x · AGPLv3");
        float line  = row_height * 0.75F;
        float top   = area.y + margin + row_height;
        float bottom = area.y + area.height - margin - row_height - 8.0F;
        canvas.setClip(ui::Rect{area.x + margin, top, area.width - 2 * margin, std::max(0.0F, bottom - top)});
        float y     = top - scroll_offset;
        float x     = area.x + margin + label_width;
        float width = area.width - 2 * margin - label_width;
        for (const auto &[label, value] : rows)
        {
            canvas.text({area.x + margin, y}, label, ui::look::text_dim);
            canvas.textElided({x, y}, value, ui::look::text, width);
            if (label == "温度" && throttling) // a red or green circle after the text
            {
                // centered on the letters, not on the line: the text sits at the top of the line, and its height
                // holds the descenders below the letters
                float     size   = canvas.textHeight() * 0.5F;
                float     left   = x + std::min(canvas.textWidth(value) + size * 0.5F, width - size);
                float     circle_top = y + canvas.textHeight() * 0.45F - size / 2;
                ui::Color color  = *throttling ? ui::look::error : ui::look::check;
                canvas.fillRoundedRect({left, circle_top, size, size}, size / 2, color, color);
            }
            y += line;
        }
        canvas.text({area.x + margin, y}, "正在下载", ui::look::text_dim);
        if (loading.empty())
        {
            canvas.text({x, y}, "-", ui::look::text);
            y += line;
        }
        for (const auto &[name, amount] : loading)
        {
            float right = canvas.textWidth(amount);
            canvas.textElided({x, y}, name, ui::look::text, width - right - (right > 0 ? 16 : 0));
            canvas.text({x + width - right, y}, amount, ui::look::text);
            y += line;
        }
        canvas.text({area.x + margin, y}, "正在播放", ui::look::text_dim);
        if (media.empty())
            canvas.text({x, y}, "-", ui::look::text);
        for (const std::string &each : media)
        {
            canvas.textElided({x, y}, each, ui::look::text, width);
            y += line;
        }
        canvas.setClip(std::nullopt);
        if (scroll_limit > 0)
            canvas.textElided({area.x + margin, bottom + 18.0F}, "滚轮或方向键滚动", ui::look::text_dim,
                              std::max(0.0F, (area.width - button_width) / 2 - 2 * margin));
        close.draw(canvas);
    }

    void DebugDialog::input(const ui::KeyboardInput &input)
    {
        if (const auto *key = std::get_if<ui::EditKey>(&input);
            key != nullptr && (*key == ui::EditKey::Escape || *key == ui::EditKey::Enter))
            state = Result::Rejected;
    }

    void DebugDialog::check()
    {
        if (close.takePress())
            state = Result::Rejected;
    }
}
