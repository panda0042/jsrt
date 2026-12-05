# Wslay in Fig

Upstream: https://github.com/tatsuhiro-t/wslay
Commit: `0e7d106ff89ad6638090fd811a9b2e4c5dda8d40`
Source archive SHA-256: `ce62e7108b2f281c630ce3b12470703f208bc5c97bc3a5ba61e7591838c52448`
License: MIT (see COPYING).

Fig builds the upstream library sources with its Wave build tool. Local changes
reject a one-byte Close payload, validate Close reasons across input chunk
boundaries, and expose an opt-in receive call that yields after one complete
message (including control messages) for bounded host dispatch. Fig also maps
malformed frames to Close 1002 and tracks application data independently from
control messages so control traffic cannot delay a locally requested Close.
The Close code check includes IANA codes 1012 through 1014 and reserves
outbound 1010 for the client.

Fig enables segmented backing storage for large outbound messages. A frame
keeps its original wire format while the codec releases payload segments as
they are written. The host can then bound pending payload bytes without
charging the whole original allocation after a partial write.
The active segment can retain its already-written prefix until consumed.
