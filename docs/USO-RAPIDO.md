# Guía de Uso Rápido

Esta guía te permite probar el sistema completo en pocos minutos.

## 🌐 Puertos del Sistema

| Servicio | Puerto | URL |
|----------|--------|-----|
| Frontend (Nginx) | 5080 | http://192.168.1.24:5080 |
| Backend (Signaling) | 5100 | ws://192.168.1.24:5100/ws/signaling |
| STUN/TURN (Coturn) | 5478 | turn:192.168.1.24:5478 |

---

## 🚀 Despliegue con Gitea Actions

Este es el flujo normal: haces push a Gitea y el pipeline despliega automáticamente.

### Requisitos Previos

1. **Gitea funcionando** con Actions habilitado
2. **Runner de Gitea** registrado y corriendo
3. **Secret** `DEPLOY_SSH_KEY` configurado en el repositorio

### Pasos

```bash
# 1. Añade el remote de Gitea (si no lo tienes)
git remote add gitea http://192.168.1.24:3000/tu-usuario/file-p2p.git

# 2. Push
git add .
git commit -m "Deploy"
git push gitea main

# 3. Ve a Gitea > tu repo > Actions para ver el progreso

# 4. Cuando termine (~3-5 min), accede a:
#    http://192.168.1.24:5080
```

### ¿Qué hace el Pipeline?

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         PIPELINE AUTOMÁTICO                                 │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  git push                                                                   │
│      │                                                                      │
│      ▼                                                                      │
│  ┌─────────────────────────────────────────────────────────────────────┐   │
│  │   1. Copia archivos al servidor via rsync                           │   │
│  │   2. docker build (construye imagen Java)                           │   │
│  │   3. docker compose up -d (arranca servicios)                        │   │
│  │   4. Verifica health checks                                          │   │
│  └─────────────────────────────────────────────────────────────────────┘   │
│                                                                             │
│  Resultado:                                                                 │
│    - Frontend: http://192.168.1.24:5080                                    │
│    - Backend:  ws://192.168.1.24:5100/ws/signaling                         │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## 🧪 Desarrollo Local

Para probar en tu máquina antes de hacer deploy.

### Requisitos
- Java 25 instalado
- Maven 3.9+

### Pasos

```bash
# 1. Compilar y ejecutar servidor
mvn clean compile exec:java -Dexec.mainClass="com.p2p.App" -Dserver.port=5100

# 2. En otra terminal, servir el frontend
cd frontend
python3 -m http.server 5080

# 3. Abrir http://localhost:5080 en el navegador
```

---

## 🐳 Docker Compose Local

Para simular el entorno de producción en tu máquina.

```bash
# Construir y arrancar
docker compose up -d --build

# Ver logs
docker compose logs -f

# Parar
docker compose down
```

---

## 📡 Verificar que Todo Funciona

```bash
# Health check del backend
curl http://192.168.1.24:5100/health
# Respuesta: OK

# Estadísticas
curl http://192.168.1.24:5100/stats
# Respuesta: JSON con salas activas, etc.

# Frontend
curl -I http://192.168.1.24:5080/
# Respuesta: HTTP/1.1 200 OK
```

---

## 🎯 Probar Transferencia de Archivos

1. Abre http://192.168.1.24:5080 en **dos navegadores/pestañas**
2. En ambos, introduce el mismo Room ID (ej: `test-123`)
3. Click "Connect" en ambos
4. Deberías ver "Peer joined" en los logs
5. Selecciona un archivo en uno y envíalo

---

## ❓ Problemas Comunes

### "WebSocket connection failed"
- Verifica backend: `curl http://192.168.1.24:5100/health`
- Mira logs: `docker logs p2p-signaling`

### "Los peers no se conectan"
- Verifica que ambos usan el mismo Room ID
- Abre consola del navegador (F12) para ver errores

### "El pipeline falla"
- Ve a Gitea > Actions > click en el workflow
- Revisa el log del step que falló

---

## 🔧 Comandos Útiles

```bash
# Ver contenedores
docker ps

# Ver logs
docker logs -f p2p-signaling
docker logs -f p2p-frontend

# Reiniciar
docker compose restart

# Parar
docker compose down
```

