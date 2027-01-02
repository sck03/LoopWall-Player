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
#ifndef GARLIC_CORE_TESTS_RAW_HTTP_HPP
#define GARLIC_CORE_TESTS_RAW_HTTP_HPP

#ifdef _WIN32
#include <winsock2.h>
#else
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>
#endif

#include <algorithm>
#include <charconv>

#include <cstdint>
#include <string>

namespace garlic::core::tests
{
    /// Sends a raw HTTP request to 127.0.0.1 and returns the raw response (blocking: call it from its own thread).
    inline std::string sendRaw(std::uint16_t port, const std::string &request)
    {
#ifdef _WIN32
        WSADATA data{};
        if (::WSAStartup(MAKEWORD(2, 2), &data) != 0)
            return "socket initialization failed";
        struct Session { ~Session() { ::WSACleanup(); } } session;
        const SOCKET fd = ::socket(AF_INET, SOCK_STREAM, 0);
        if (fd == INVALID_SOCKET)
            return "socket failed";
        struct Socket { SOCKET value; ~Socket() { ::closesocket(value); } } socket{fd};
        const DWORD limit = 10000;
        constexpr int flags = 0;
#else
        const int fd = ::socket(AF_INET, SOCK_STREAM, 0);
        if (fd < 0)
            return "socket failed";
        struct Socket { int value; ~Socket() { ::close(value); } } socket{fd};
        const timeval limit{10, 0};
        constexpr int flags = MSG_NOSIGNAL;
#endif
        const auto *timeout = reinterpret_cast<const char *>(&limit);
        if (::setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, timeout, sizeof(limit)) != 0 ||
            ::setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, timeout, sizeof(limit)) != 0)
            return "socket timeout setup failed";
        sockaddr_in address{};
        address.sin_family      = AF_INET;
        address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
        address.sin_port        = htons(port);
        if (::connect(fd, reinterpret_cast<sockaddr *>(&address), sizeof(address)) != 0)
            return "connect failed";

        std::size_t sent = 0;
        while (sent < request.size())
        {
            const auto chunk = static_cast<int>(std::min<std::size_t>(request.size() - sent, 65536));
            const auto n = ::send(fd, request.data() + sent, chunk, flags);
            if (n <= 0)
                break;
            sent += static_cast<std::size_t>(n);
        }

        std::string response;
        char        buffer[4096];
        for (;;)
        {
            const auto n = ::recv(fd, buffer, sizeof(buffer), 0);
            if (n <= 0)
                break;
            response.append(buffer, static_cast<std::size_t>(n));
        }
        return response;
    }

    inline int statusOf(const std::string &response)
    {
        const auto space = response.find(' ');
        if (space == std::string::npos || response.size() - space < 4)
            return 0;
        const auto *first = response.data() + space + 1;
        int status = 0;
        const auto result = std::from_chars(first, first + 3, status);
        return result.ec == std::errc{} && result.ptr == first + 3 ? status : 0;
    }

    inline std::string bodyOf(const std::string &response)
    {
        auto end = response.find("\r\n\r\n");
        return end == std::string::npos ? "" : response.substr(end + 4);
    }
}

#endif // GARLIC_CORE_TESTS_RAW_HTTP_HPP
