/* wslay callback and struct ABI. Buffers, limits and scheduling live in Wave. */
#include <stdint.h>
#include <wslay/wslay.h>

const char *jsrt_ws_server_codec_version(void) {
    return WSLAY_VERSION;
}

extern int64_t jsrt_ws_read_input(void *, uint8_t *, int64_t);
extern int32_t jsrt_ws_frame_start(void *, int32_t, uint64_t);
extern void jsrt_ws_frame_chunk(void *, const uint8_t *, int64_t);
extern void jsrt_ws_message(void *, int32_t, const uint8_t *, int64_t, int32_t);

static ssize_t read_input(wslay_event_context_ptr ctx, uint8_t *bytes, size_t length, int flags,
                          void *peer) {
    (void)flags;
    int64_t count = jsrt_ws_read_input(peer, bytes, (int64_t)length);
    if (count == 0) {
        wslay_event_set_error(ctx, WSLAY_ERR_WOULDBLOCK);
        return -1;
    }
    return (ssize_t)count;
}

static void frame_start(wslay_event_context_ptr ctx,
                        const struct wslay_event_on_frame_recv_start_arg *arg, void *peer) {
    if (jsrt_ws_frame_start(peer, arg->opcode, arg->payload_length) != 0) {
        wslay_event_shutdown_read(ctx);
    }
}

static void frame_chunk(wslay_event_context_ptr ctx,
                        const struct wslay_event_on_frame_recv_chunk_arg *arg, void *peer) {
    (void)ctx;
    jsrt_ws_frame_chunk(peer, arg->data, (int64_t)arg->data_length);
}

static void message(wslay_event_context_ptr ctx, const struct wslay_event_on_msg_recv_arg *arg,
                    void *peer) {
    (void)ctx;
    jsrt_ws_message(peer, arg->opcode, arg->msg, (int64_t)arg->msg_length, arg->status_code);
}

wslay_event_context_ptr jsrt_ws_create(void *peer, int64_t limit) {
    static const struct wslay_event_callbacks callbacks = {
        .recv_callback = read_input,
        .on_frame_recv_start_callback = frame_start,
        .on_frame_recv_chunk_callback = frame_chunk,
        .on_msg_recv_callback = message,
    };
    wslay_event_context_ptr ctx;
    if (wslay_event_context_server_init(&ctx, &callbacks, peer) != 0) {
        return NULL;
    }
    wslay_event_config_set_no_buffering(ctx, 1);
    wslay_event_config_set_max_recv_msg_length(ctx, (uint64_t)limit);
    return ctx;
}

int32_t jsrt_ws_queue(wslay_event_context_ptr ctx, int32_t opcode, const uint8_t *bytes,
                      int64_t length) {
    const struct wslay_event_msg message = {
        .opcode = (uint8_t)opcode,
        .msg = bytes,
        .msg_length = (size_t)length,
    };
    return wslay_event_queue_msg(ctx, &message);
}

int32_t jsrt_ws_queue_close(wslay_event_context_ptr ctx, int32_t code, const uint8_t *reason,
                            int64_t length) {
    return wslay_event_queue_close(ctx, (uint16_t)code, reason, (size_t)length);
}
