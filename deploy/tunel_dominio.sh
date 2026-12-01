#!/usr/bin/env bash
# Publica UniRaite en un dominio propio con un Cloudflare Tunnel con nombre (URL fija + HTTPS).
# Requisitos: el dominio está en Cloudflare y ya se ejecutó una vez `cloudflared tunnel login`
# (deja /root/.cloudflared/cert.pem).
# Uso (en WSL): sudo DOMINIO=125630.xyz bash /mnt/c/Users/garci/uniraite/deploy/tunel_dominio.sh
set -euo pipefail

DOMINIO="${DOMINIO:?Define DOMINIO, p. ej. DOMINIO=125630.xyz}"
NOMBRE="${TUNEL:-uniraite}"
CF=$(command -v cloudflared)
CONF_DIR=/etc/cloudflared

if [ ! -f /root/.cloudflared/cert.pem ]; then
  echo "Falta autorizar Cloudflare. Ejecuta primero: sudo cloudflared tunnel login"
  exit 1
fi

echo "==> Túnel '$NOMBRE'"
if ! "$CF" tunnel list -o json | grep -q "\"name\":\"$NOMBRE\""; then
  "$CF" tunnel create "$NOMBRE"
fi
ID=$("$CF" tunnel list -o json | grep -oE "\"id\":\"[0-9a-f-]+\",\"name\":\"$NOMBRE\"" | grep -oE '[0-9a-f-]{36}')
mkdir -p "$CONF_DIR"
cp "/root/.cloudflared/$ID.json" "$CONF_DIR/$ID.json"
chmod 600 "$CONF_DIR/$ID.json"

cat > "$CONF_DIR/config.yml" <<EOF
tunnel: $ID
credentials-file: $CONF_DIR/$ID.json
protocol: http2
edge-ip-version: "4"
ingress:
  - hostname: $DOMINIO
    service: http://localhost:80
  - hostname: www.$DOMINIO
    service: http://localhost:80
  - service: http_status:404
EOF

echo "==> DNS: $DOMINIO y www.$DOMINIO -> túnel"
"$CF" tunnel route dns --overwrite-dns "$NOMBRE" "$DOMINIO"
"$CF" tunnel route dns --overwrite-dns "$NOMBRE" "www.$DOMINIO"

echo "==> Servicio (reemplaza al túnel temporal de trycloudflare)"
cat > /etc/systemd/system/uniraite-tunnel.service <<EOF
[Unit]
Description=UniRaite - Cloudflare Tunnel ($DOMINIO)
After=network-online.target nginx.service
Wants=network-online.target

[Service]
ExecStart=$CF --no-autoupdate tunnel --config $CONF_DIR/config.yml run
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable uniraite-tunnel >/dev/null 2>&1
systemctl restart uniraite-tunnel
echo "https://$DOMINIO" > /opt/uniraite/url_publica.txt

echo "==> Esperando a que responda https://$DOMINIO/api/salud"
for _ in $(seq 1 30); do
  if curl -fsS "https://$DOMINIO/api/salud" 2>/dev/null; then echo; echo "Listo: https://$DOMINIO"; exit 0; fi
  sleep 3
done
echo "El túnel arrancó pero el dominio aún no responde (el DNS puede tardar unos minutos)."
echo "Revisa: journalctl -u uniraite-tunnel -n 50"
