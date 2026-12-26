# Puente de Celyn (alfa)

Une el celular con la computadora sin abrir puertos: los dos se conectan a este servidor y él pasa los mensajes de uno a otro. Van cifrados entre los dos aparatos; el puente no los guarda ni los registra.

## Qué hace falta
- Un servidor Linux con Node 20 o posterior y [Caddy](https://caddyserver.com/docs/install).
- Un dominio o subdominio que apunte a la IP del servidor (registro A, y AAAA si usas IPv6).
- Los puertos 80 y 443 abiertos. El 8787 no: el puente solo escucha dentro del servidor.

## Instalar
1. En tu computadora, dentro del repositorio, prepara los archivos. Quedan en `release/relay`:

```bash
npm ci && npm run relay:pack
```

2. Copia esa carpeta al servidor como `/opt/celyn-relay`.
3. En el servidor, activa el servicio:

```bash
sudo cp /opt/celyn-relay/celyn-relay.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now celyn-relay
```

4. Pon tu dominio en el `Caddyfile`, añádelo a `/etc/caddy/Caddyfile` y recarga Caddy:

```bash
sudo systemctl reload caddy
```

5. Abre `https://tu-dominio/healthz` en el navegador: debe responder `ok`.
6. En Celyn: `Ctrl+K` → «Conectar mi celular…» → escribe `https://tu-dominio` → Activar.

## Opciones
| Variable | Para qué |
|---|---|
| `CELYN_RELAY_ALLOW` | Códigos de las computadoras admitidas, separados por comas. Vacío: cualquiera puede usar tu puente y gastar tu tráfico. Celyn enseña su código cuando el puente la rechaza |
| `CELYN_RELAY_TRUST_PROXY` | `1` si Caddy está delante, para que los límites cuenten por celular y no por Caddy |
| `CELYN_RELAY_PORT`, `CELYN_RELAY_BIND` | Puerto e interfaz (8787 en 127.0.0.1) |
| `CELYN_RELAY_DIST` | Carpeta con la página del celular |

## Límites conocidos
- La página del celular también sale de este servidor. Quien lo controle podría cambiarla y saltarse el cifrado: protégelo como si fuera cada una de las computadoras conectadas.
- No hay cuentas, cobros ni alta disponibilidad. No lo ofrezcas de pago sin una revisión de seguridad externa.
