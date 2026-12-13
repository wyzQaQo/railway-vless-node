# railway-vless-node

A minimal **VLESS over WebSocket** node designed for Railway's free tier.

## Endpoints

| Path | Description |
|------|-------------|
| `GET /` | health check → `ok` |
| `GET /sub` | base64-encoded VLESS subscription (two nodes) |
| `/ws` | VLESS over WebSocket inbound |

## Config (environment variables)

- `PORT` — listen port (default `8080`)
- `VLESS_UUID` — client UUID
- `SUB_US_HOST` — public host for the US West node
- `SUB_SG_HOST` — public host for the Singapore node
- `REGION_LABEL` — region label (informational)

## Subscription format

`/sub` returns two `vless://` links (CN remarks), overall base64-encoded:

```
美国加利福尼亚机房
新加坡机房
```

Parameters: `encryption=none&security=none&type=ws&path=%2Fws`.

## Local run

```bash
npm install
PORT=8080 node server.js
```
