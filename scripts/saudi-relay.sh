#!/bin/bash
# The radar's relay inside Saudi Arabia. Paste this whole file as the "cloud-init script" of a new Ubuntu machine,
# after replacing the token on the next line with the value of SAUDI_RELAY_TOKEN in Railway.
TOKEN='REPLACE_ME'
PORT=8443
set -eu
case "$TOKEN" in REPLACE_ME|*[!A-Za-z0-9]*) echo 'Set TOKEN to letters and digits first' >&2; exit 1;; esac
[ ${#TOKEN} -ge 32 ] || { echo 'TOKEN must be at least 32 characters' >&2; exit 1; }

mkdir -p /opt/saudi-relay
cat > /opt/saudi-relay/relay.py <<'PY'
"""CONNECT relay for the listed sites only, port 443 only, with a token. It never sees page contents (TLS passes through)."""
import asyncio, hmac, os
HOSTS = {'ehsan.sa', 'alwatan.com.sa', 'jch.org.sa', 'abh.org.sa', 'bankalbilad.com.sa', 'sib.com.sa', 'anb.com.sa', 'bsf.sa', 'sab.com', 'bupa.com.sa'}
TOKEN, PORT = os.environ['RELAY_TOKEN'], int(os.environ.get('RELAY_PORT', '8443'))
slots = asyncio.Semaphore(40)

async def pipe(reader, writer):
    try:
        while data := await asyncio.wait_for(reader.read(65536), 60):
            writer.write(data); await writer.drain()
    except (OSError, asyncio.TimeoutError):
        pass
    finally:
        writer.close()

def verdict(head):
    lines = head.decode('latin-1').split('\r\n')
    parts = lines[0].split(' ')
    headers = {k.strip().lower(): v.strip() for k, _, v in (line.partition(':') for line in lines[1:])}
    if not hmac.compare_digest(headers.get('proxy-authorization', '').encode(), f'Bearer {TOKEN}'.encode()): return 407, ''
    if len(parts) != 3 or parts[0] != 'CONNECT': return 405, ''
    host, _, port = parts[1].lower().rpartition(':')
    return (200, host) if port == '443' and host.removeprefix('www.') in HOSTS else (403, '')

async def serve(reader, writer):
    async with slots:
        try:
            status, host = verdict(await asyncio.wait_for(reader.readuntil(b'\r\n\r\n'), 10))
            if status == 200:
                # Some of these sites publish an IPv6 address that never answers: try IPv4 beside it.
                try: up_reader, up_writer = await asyncio.wait_for(asyncio.open_connection(host, 443, happy_eyeballs_delay=0.25), 10)
                except (OSError, asyncio.TimeoutError): status = 502
            writer.write(f'HTTP/1.1 {status} {"OK" if status == 200 else "Refused"}\r\n\r\n'.encode()); await writer.drain()
            if status == 200: await asyncio.gather(pipe(reader, up_writer), pipe(up_reader, writer))
        except (OSError, asyncio.TimeoutError, asyncio.IncompleteReadError, asyncio.LimitOverrunError):
            pass
        finally:
            writer.close()

async def main():
    server = await asyncio.start_server(serve, '0.0.0.0', PORT, limit=8192)
    async with server: await server.serve_forever()
asyncio.run(main())
PY

install -m 600 /dev/null /etc/saudi-relay.env
printf 'RELAY_TOKEN=%s\nRELAY_PORT=%s\n' "$TOKEN" "$PORT" > /etc/saudi-relay.env
cat > /etc/systemd/system/saudi-relay.service <<'UNIT'
[Unit]
Description=Qalbi radar relay
After=network-online.target
Wants=network-online.target
[Service]
EnvironmentFile=/etc/saudi-relay.env
ExecStart=/usr/bin/python3 /opt/saudi-relay/relay.py
DynamicUser=yes
ProtectSystem=strict
ProtectHome=yes
NoNewPrivileges=yes
Restart=always
RestartSec=5
[Install]
WantedBy=multi-user.target
UNIT
# Oracle's Ubuntu images refuse every port but 22 until a rule says otherwise.
iptables -C INPUT -p tcp --dport "$PORT" -j ACCEPT 2>/dev/null || iptables -I INPUT 1 -p tcp --dport "$PORT" -j ACCEPT
command -v netfilter-persistent >/dev/null && netfilter-persistent save || true
systemctl daemon-reload
systemctl enable --now saudi-relay
