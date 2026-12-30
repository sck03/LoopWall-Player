/*
 * Copyright (C) 2026 Nikolaos Sagiadinos <garlic@saghiadinos.de>
 * SPDX-License-Identifier: AGPL-3.0-only
 */
package com.sagiadinos.garlic.player.java;

import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;

/**
 * Asynchronous client of the launcher's signature-checked SettingsProvider.
 * Transport is deliberately provider-only: failure never selects a legacy broadcast.
 * The caller supplies one serial executor shared with its other provider writes.
 */
final class LauncherProviderClient
{
    static final String METHOD_COMMAND = "command";
    static final String METHOD_LIFECYCLE = "player_lifecycle";

    interface Transport
    {
        String call(String method, String argument, Map<String, String> extras);
    }

    interface ResultObserver
    {
        /** On the executor thread, except QUEUE_REJECTED on the submitting thread. */
        void onResult(Result result);
    }

    enum Status
    {
        ACCEPTED, REJECTED, INVALID_RESPONSE, PERMISSION_DENIED,
        UNAVAILABLE_OR_UNSUPPORTED, FAILED, QUEUE_REJECTED
    }

    static final class Result
    {
        final String method;
        final String argument;
        final Status status;
        final RuntimeException error;

        Result(String method, String argument, Status status, RuntimeException error)
        {
            this.method = method;
            this.argument = argument;
            this.status = status;
            this.error = error;
        }

        boolean accepted()
        {
            return status == Status.ACCEPTED;
        }

        String message()
        {
            return "SettingsProvider " + method + "/" + argument + ": " + status
                   + (error == null ? "" : " (" + error.getClass().getSimpleName() + ": " + error.getMessage() + ")");
        }
    }

    private final Executor executor;
    private final Transport transport;
    private final ResultObserver observer;

    LauncherProviderClient(Executor executor, Transport transport, ResultObserver observer)
    {
        this.executor = Objects.requireNonNull(executor);
        this.transport = Objects.requireNonNull(transport);
        this.observer = Objects.requireNonNull(observer);
    }

    void command(String command, Map<String, String> extras)
    {
        submit(METHOD_COMMAND, command, extras);
    }

    void playerClosed()
    {
        submit(METHOD_LIFECYCLE, "closed", null);
    }

    private void submit(String method, String argument, Map<String, String> extras)
    {
        // The UI can release or change its input as soon as submission returns.
        Map<String, String> snapshot = extras == null ? null
                : Collections.unmodifiableMap(new HashMap<>(extras));
        try
        {
            executor.execute(() -> perform(method, argument, snapshot));
        }
        catch (RejectedExecutionException error)
        {
            observer.onResult(new Result(method, argument, Status.QUEUE_REJECTED, error));
        }
    }

    private void perform(String method, String argument, Map<String, String> extras)
    {
        Result result;
        try
        {
            String answer = transport.call(method, argument, extras);
            Status status = "accepted".equals(answer) ? Status.ACCEPTED
                    : "rejected".equals(answer) ? Status.REJECTED : Status.INVALID_RESPONSE;
            result = new Result(method, argument, status, null);
        }
        catch (SecurityException error)
        {
            result = new Result(method, argument, Status.PERMISSION_DENIED, error);
        }
        catch (IllegalArgumentException | UnsupportedOperationException error)
        {
            result = new Result(method, argument, Status.UNAVAILABLE_OR_UNSUPPORTED, error);
        }
        catch (RuntimeException error)
        {
            result = new Result(method, argument, Status.FAILED, error);
        }
        observer.onResult(result);
    }
}
