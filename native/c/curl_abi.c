/* Stable libcurl variadic/function-pointer/structure ABI adaptation only. */
#include <stdint.h>
#include <stddef.h>
extern int curl_easy_setopt(void *, int, ...);
extern int curl_easy_getinfo(void *, int, ...);
extern void *curl_multi_info_read(void *, int *);
extern int curl_multi_poll(void *, void *, unsigned, int, int *);
int jsrt_curl_set_long(void *h, int key, int64_t value) {
    return curl_easy_setopt(h, key, (long)value);
}
int jsrt_curl_set_ptr(void *h, int key, void *value) {
    return curl_easy_setopt(h, key, value);
}
int64_t jsrt_curl_get_long(void *h, int key) {
    long value = 0;
    return curl_easy_getinfo(h, key, &value) ? -1 : value;
}
void *jsrt_curl_get_ptr(void *h, int key) {
    void *value = NULL;
    return curl_easy_getinfo(h, key, &value) ? NULL : value;
}
struct Message {
    int msg;
    void *easy;
    union {
        void *value;
        int result;
    } data;
};
void *jsrt_curl_message(void *m, int32_t *result) {
    int remaining;
    struct Message *message;
    while ((message = curl_multi_info_read(m, &remaining))) {
        if (message->msg == 1) {
            *result = message->data.result;
            return message->easy;
        }
    }
    return NULL;
}
struct WaitFd {
    int fd;
    short events, revents;
};
int jsrt_curl_poll(void *m, int fd1, int fd2, int timeout) {
    struct WaitFd descriptors[2];
    unsigned count = 0;
    if (fd1 >= 0)
        descriptors[count++] = (struct WaitFd){fd1, 1, 0};
    if (fd2 >= 0)
        descriptors[count++] = (struct WaitFd){fd2, 1, 0};
    return curl_multi_poll(m, descriptors, count, timeout, NULL);
}
int jsrt_curl_poll_fds(void *m, struct WaitFd *fds, unsigned count, int timeout) {
    return curl_multi_poll(m, fds, count, timeout, NULL);
}

/* Public curl_ws_frame layout from libcurl's Linux ABI. */
struct CurlFrame {
    int age;
    int flags;
    int64_t offset;
    int64_t bytesleft;
};
extern int curl_ws_recv(void *, void *, size_t, size_t *, const struct CurlFrame **);
int jsrt_ws_socket(void *easy) {
    int socket = -1;
    return curl_easy_getinfo(easy, 0x50002c, &socket) ? -1 : socket;
}
int jsrt_ws_receive(void *easy, void *bytes, size_t capacity, size_t *length, int *flags,
                    int64_t *offset, int64_t *left) {
    const struct CurlFrame *frame = NULL;
    int status = curl_ws_recv(easy, bytes, capacity, length, &frame);
    if (status == 0 && frame) {
        *flags = frame->flags;
        *offset = frame->offset;
        *left = frame->bytesleft;
    }
    return status;
}
static size_t reject_body(char *bytes, size_t size, size_t count, void *data) {
    (void)bytes;
    (void)size;
    (void)count;
    (void)data;
    return 0;
}
extern size_t jsrt_websocket_header(char *, size_t, size_t, void *);
extern void jsrt_websocket_request_headers(void *, const char *, size_t, void *);
enum {
    WS_CURL_HEADER_OUT = 2,
    WS_CURL_VERBOSE = 41,
    WS_CURL_DEBUG_FUNCTION = 20094,
    WS_CURL_DEBUG_DATA = 10095
};
static int ws_handshake_debug(void *easy, int type, char *bytes, size_t length, void *connection) {
    if (type == WS_CURL_HEADER_OUT) {
        jsrt_websocket_request_headers(easy, bytes, length, connection);
    }
    return 0;
}
int jsrt_ws_handshake_callbacks(void *easy, void *connection) {
    int status = curl_easy_setopt(easy, 20011, reject_body);
    if (status == 0) {
        status = curl_easy_setopt(easy, 20079, jsrt_websocket_header);
    }
    if (status == 0) {
        status = curl_easy_setopt(easy, 10029, connection);
    }
    if (status == 0) {
        status = curl_easy_setopt(easy, WS_CURL_DEBUG_FUNCTION, ws_handshake_debug);
    }
    if (status == 0) {
        status = curl_easy_setopt(easy, WS_CURL_DEBUG_DATA, connection);
    }
    if (status == 0) {
        status = curl_easy_setopt(easy, WS_CURL_VERBOSE, 1L);
    }
    return status;
}
extern size_t jsrt_curl_body(char *, size_t, size_t, void *);
extern size_t jsrt_curl_header(char *, size_t, size_t, void *);
extern size_t jsrt_curl_upload(char *, size_t, size_t, void *);
void *jsrt_curl_native_callback(int kind) {
    if (kind == 2)
        return (void *)jsrt_curl_upload;
    return kind ? (void *)jsrt_curl_header : (void *)jsrt_curl_body;
}
struct Version {
    int age;
    const char *version;
    unsigned version_num;
    const char *host;
    int features;
    const char *ssl_version;
    long ssl_version_num;
    const char *libz_version;
    const char *const *protocols;
};
extern const struct Version *curl_version_info(int);
int jsrt_curl_features(void) {
    return curl_version_info(0)->features;
}
unsigned jsrt_curl_version_number(void) {
    return curl_version_info(0)->version_num;
}
int jsrt_ws_protocols(void) {
    int supported = 0;
    for (const char *const *p = curl_version_info(0)->protocols; p && *p; ++p) {
        const char *name = *p;
        if (name[0] == 'w' && name[1] == 's') {
            if (name[2] == '\0')
                supported |= 1;
            else if (name[2] == 's' && name[3] == '\0')
                supported |= 2;
        }
    }
    return supported;
}
typedef const void *Value;
typedef Value (*Callback)(const void *, void *, void *, size_t, const Value *, Value *);
extern void *jsrt_websocket_construct(const void *, void *, size_t, const Value *, Value *);
extern Value jsrt_websocket_method(const void *, void *, void *, size_t, const Value *, Value *);
void *jsrt_websocket_callback(int constructing) {
    return constructing ? (void *)jsrt_websocket_construct : (void *)jsrt_websocket_method;
}
extern Value jsrt_client_api(const void *, void *, void *, size_t, const Value *, Value *);
extern Value jsrt_client_hook(const void *, void *, void *, size_t, const Value *, Value *);
extern Value jsrt_client_header_get(const void *, void *, void *, size_t, const Value *, Value *);
extern Value jsrt_client_abort(const void *, void *, void *, size_t, const Value *, Value *);
Callback jsrt_client_callback(int kind) {
    if (kind == 11 || kind == 12)
        return jsrt_client_abort;
    if (kind < 5)
        return jsrt_client_api;
    if (kind == 8 || kind == 9)
        return jsrt_client_header_get;
    return jsrt_client_hook;
}
