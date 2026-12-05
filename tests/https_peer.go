// Independent TLS protocol peer for JSC/Wave regression tests.
// The Wave harness builds, starts, stops and removes this isolated helper.
package main

import (
    "crypto/sha1"
    "crypto/tls"
    "encoding/base64"
    "encoding/binary"
    "flag"
    "fmt"
    "io"
    "net"
    "net/http"
    "os"
    "strings"
    "sync/atomic"
    "time"
)

const maxBodyBytes = 8 * 1024 * 1024

// Upload counters let the client prove that an abort reached the transport.
// received counts body bytes read by the hold-upload endpoints; aborted counts uploads whose
// body ended with a transport error instead of a clean EOF.
var receivedBytes int64
var abortedUploads int64
var closeDuringSendOutcome = make(chan bool, 1)

func main() {
    listen := flag.String("listen", "127.0.0.1:0", "loopback address")
    cert := flag.String("cert", "", "test certificate")
    key := flag.String("key", "", "test private key")
    wsPortFile := flag.String("ws-port-file", "", "plain WebSocket fixture port file")
    flag.Parse()

    server := &http.Server{
        Addr:              *listen,
        ReadHeaderTimeout: 5 * time.Second,
        IdleTimeout:       5 * time.Second,
        TLSConfig:         &tls.Config{MinVersion: tls.VersionTLS12},
        TLSNextProto:      make(map[string]func(*http.Server, *tls.Conn, http.Handler)),
    }
    server.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
        defer r.Body.Close()
        if strings.HasPrefix(r.URL.Path, "/ws/") {
            websocketPeer(w, r)
            return
        }
        switch r.URL.Path {
        case "/echo", "/slow":
            reader := http.MaxBytesReader(w, r.Body, maxBodyBytes)
            var body []byte
            var err error
            if r.URL.Path == "/slow" {
                chunk := make([]byte, 1024)
                for {
                    n, readErr := reader.Read(chunk)
                    body = append(body, chunk[:n]...)
                    if readErr != nil {
                        if readErr != io.EOF {
                            err = readErr
                        }
                        break
                    }
                    time.Sleep(time.Millisecond)
                }
            } else {
                body, err = io.ReadAll(reader)
            }
            if err != nil {
                http.Error(w, "invalid upload", http.StatusBadRequest)
                return
            }
            w.Header().Set("X-Upload-Type", r.Header.Get("Content-Type"))
            _, _ = w.Write(body)
        case "/hold-upload", "/hold-upload-slow":
            // Never replies until the body ends, so the request stays in flight until
            // the client aborts or the safety deadline passes. The slow variant
            // reads 4 KiB per millisecond so a finite body cannot finish first.
            size := 65536
            pause := time.Duration(0)
            if r.URL.Path == "/hold-upload-slow" {
                size = 4096
                pause = time.Millisecond
            }
            chunk := make([]byte, size)
            deadline := time.Now().Add(15 * time.Second)
            for time.Now().Before(deadline) {
                n, readErr := r.Body.Read(chunk)
                atomic.AddInt64(&receivedBytes, int64(n))
                if readErr == io.EOF {
                    _, _ = io.WriteString(w, "complete")
                    return
                }
                if readErr != nil {
                    atomic.AddInt64(&abortedUploads, 1)
                    return
                }
                if pause > 0 {
                    time.Sleep(pause)
                }
            }
        case "/stats":
            fmt.Fprintf(w, "%d %d", atomic.LoadInt64(&receivedBytes), atomic.LoadInt64(&abortedUploads))
        case "/close-during-send-outcome":
            select {
            case verified := <-closeDuringSendOutcome:
                fmt.Fprint(w, verified)
            case <-time.After(2 * time.Second):
                http.Error(w, "Close exchange not verified", http.StatusGatewayTimeout)
            }
        case "/stall-response":
            _, _ = io.WriteString(w, "ready")
            w.(http.Flusher).Flush()
            <-r.Context().Done()
        case "/downgrade":
            w.Header().Set("Location", "http://"+r.Host+"/")
            w.WriteHeader(http.StatusFound)
        case "/oversized-headers":
            w.Header().Set("X-Oversized", strings.Repeat("a", 20000))
            _, _ = io.WriteString(w, "oversized")
        default:
            _, _ = io.WriteString(w, "TLS peer ready")
        }
    })
    if *wsPortFile != "" {
        plain, err := net.Listen("tcp4", "127.0.0.1:0")
        if err != nil {
            fmt.Fprintln(os.Stderr, err)
            os.Exit(1)
        }
        defer plain.Close()
        port := fmt.Sprint(plain.Addr().(*net.TCPAddr).Port)
        if err := os.WriteFile(*wsPortFile, []byte(port), 0600); err != nil {
            fmt.Fprintln(os.Stderr, err)
            os.Exit(1)
        }
        plainServer := &http.Server{Handler: server.Handler, ReadHeaderTimeout: 5 * time.Second}
        go plainServer.Serve(plain)
    }
    if err := server.ListenAndServeTLS(*cert, *key); err != nil {
        fmt.Fprintln(os.Stderr, err)
        os.Exit(1)
    }
}

// The protocol peer is independent of Fig and uses Go's HTTP parser. Only its
// small WebSocket wire fixture reads or writes frames directly.
func wsFrame(op byte, data []byte) []byte {
    frame := []byte{op, byte(len(data))}
    if len(data) >= 126 && len(data) <= 65535 {
        frame = binary.BigEndian.AppendUint16([]byte{op, 126}, uint16(len(data)))
    } else if len(data) > 65535 {
        frame = binary.BigEndian.AppendUint64([]byte{op, 127}, uint64(len(data)))
    }
    return append(frame, data...)
}

func readClientFrame(r io.Reader) (byte, []byte, error) {
    var head [2]byte
    if _, err := io.ReadFull(r, head[:]); err != nil {
        return 0, nil, err
    }
    if head[1]&128 == 0 || head[0]&128 == 0 {
        return 0, nil, fmt.Errorf("expected a masked, final client frame")
    }
    size := uint64(head[1] & 127)
    switch size {
    case 126:
        var n uint16
        if err := binary.Read(r, binary.BigEndian, &n); err != nil {
            return 0, nil, err
        }
        size = uint64(n)
    case 127:
        if err := binary.Read(r, binary.BigEndian, &size); err != nil {
            return 0, nil, err
        }
    }
    if size > maxBodyBytes {
        return 0, nil, fmt.Errorf("test frame too large")
    }
    var mask [4]byte
    if _, err := io.ReadFull(r, mask[:]); err != nil {
        return 0, nil, err
    }
    data := make([]byte, size)
    if _, err := io.ReadFull(r, data); err != nil {
        return 0, nil, err
    }
    for i := range data {
        data[i] ^= mask[i%4]
    }
    return head[0] & 15, data, nil
}

func websocketPeer(w http.ResponseWriter, r *http.Request) {
    path := r.URL.Path
    if path == "/ws/rejected" {
        http.Error(w, "upgrade rejected", http.StatusBadRequest)
        return
    }
    key := r.Header.Get("Sec-WebSocket-Key")
    nonce, err := base64.StdEncoding.DecodeString(key)
    if err != nil || len(nonce) != 16 || len(r.Header.Values("Sec-WebSocket-Key")) != 1 ||
        r.Header.Get("Sec-WebSocket-Version") != "13" {
        http.Error(w, "missing WebSocket headers", http.StatusBadRequest)
        return
    }
    conn, stream, err := w.(http.Hijacker).Hijack()
    if err != nil {
        return
    }
    defer conn.Close()
    conn.SetDeadline(time.Now().Add(12 * time.Second))
    if path == "/ws/partial-send" || path == "/ws/reset-sending" || path == "/ws/close-during-send" {
        if tcp, ok := conn.(*net.TCPConn); ok {
            if tcp.SetReadBuffer(32 * 1024) != nil {
                return
            }
        }
    }
    hash := sha1.Sum([]byte(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"))
    accept := base64.StdEncoding.EncodeToString(hash[:])
    if path == "/ws/bad-accept" {
        accept = "invalid"
    }
    if path == "/ws/early-hints" {
        fmt.Fprintf(stream, "HTTP/1.1 103 Early Hints\r\nSec-WebSocket-Accept: %s\r\n\r\n", accept)
    }
    stream.WriteString("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n")
    if path == "/ws/fragmented" {
        stream.WriteString("Connection: keep-alive\r\nConnection: Upgrade\r\n")
    } else {
        stream.WriteString("Connection: keep-alive, Upgrade\r\n")
    }
    if path != "/ws/early-hints" {
        fmt.Fprintf(stream, "Sec-WebSocket-Accept: %s\r\n", accept)
    }
    switch path {
    case "/ws/fragmented":
        if r.Header.Get("Sec-WebSocket-Protocol") == "chat.v1, chat.v2" {
            stream.WriteString("Sec-WebSocket-Protocol: chat.v2\r\n")
        }
    case "/ws/bad-protocol":
        stream.WriteString("Sec-WebSocket-Protocol: unsolicited\r\n")
    case "/ws/bad-extension":
        stream.WriteString("Sec-WebSocket-Extensions: permessage-deflate\r\n")
    case "/ws/duplicate-accept":
        fmt.Fprintf(stream, "Sec-WebSocket-Accept: %s\r\n", accept)
    }
    stream.WriteString("\r\n")
    switch path {
    case "/ws/fragmented":
        stream.Write(wsFrame(1, []byte{0xe2}))
        stream.Write(wsFrame(0x89, []byte("probe")))
        stream.Write(wsFrame(0x80, []byte{0x82, 0xac}))
        stream.Write(wsFrame(0x82, []byte{1, 2, 3}))
        stream.Write(wsFrame(0x82, []byte{4, 5, 6}))
    case "/ws/bad-utf8":
        stream.Write(wsFrame(0x81, []byte{0xff}))
    case "/ws/oversized":
        stream.Write(append(binary.BigEndian.AppendUint64([]byte{0x82, 127}, 4194305), 1))
    case "/ws/peer-close":
        stream.Write(wsFrame(0x88, append([]byte{3, 233}, []byte("bye")...)))
    }
    if stream.Flush() != nil || path == "/ws/disconnect" {
        return
    }
    if path == "/ws/reset-sending" {
        var prefix [2048]byte
        if _, err := io.ReadFull(stream, prefix[:]); err == nil {
            if tcp, ok := conn.(*net.TCPConn); ok {
                tcp.SetLinger(0)
            }
        }
        return
    }
    if path == "/ws/close-during-send" {
        verified := false
        defer func() { closeDuringSendOutcome <- verified }()
        if _, err := stream.Peek(1); err != nil {
            return
        }
        stream.Write(wsFrame(0x88, []byte{3, 233}))
        if stream.Flush() != nil {
            return
        }
        op, data, err := readClientFrame(stream)
        if err != nil || op != 2 || len(data) != 3584*1024 || data[0] != 71 || data[len(data)-1] != 71 {
            return
        }
        op, data, err = readClientFrame(stream)
        // The next frame after the in-flight message must be the Close.
        verified = err == nil && op == 8 && len(data) == 2 && data[0] == 3 && data[1] == 233
        return
    }
    if path == "/ws/slow-read" {
        time.Sleep(40 * time.Millisecond)
    }
    if path == "/ws/partial-send" {
        // Leave the first frame pending while Fig admits the next sends.
        time.Sleep(80 * time.Millisecond)
        if _, err := stream.Write(wsFrame(0x89, []byte("probe"))); err != nil || stream.Flush() != nil {
            return
        }
        time.Sleep(220 * time.Millisecond)
    }
    pongCount := 0
    for {
        op, data, err := readClientFrame(stream)
        if err != nil {
            return
        }
        switch op {
        case 1, 2:
            stream.Write(wsFrame(128|op, data))
        case 8:
            if (path == "/ws/fragmented" || path == "/ws/partial-send") && pongCount != 1 {
                return
            }
            if path == "/ws/no-close-reply" {
                time.Sleep(8500 * time.Millisecond)
                return
            }
            if path != "/ws/peer-close" {
                if path == "/ws/late-close" {
                    // Put data ahead of the Close reply while Fig is in a callback.
                    time.Sleep(100 * time.Millisecond)
                    stream.Write(wsFrame(0x82, make([]byte, 32*1024)))
                }
                stream.Write(wsFrame(0x88, data))
                stream.Flush()
            }
            return
        case 10:
            if string(data) == "probe" {
                pongCount++
            }
        }
        if stream.Flush() != nil {
            return
        }
    }
}
