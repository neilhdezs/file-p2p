#!/bin/bash
# Manual Deployment Script - Bypass Gitea Actions

SERVER_IP="192.168.1.24"
SERVER_USER="nhsserver"
DEPLOY_PATH="/home/nhsserver/p2p-signaling"

echo "══════════════════════════════════════════════════════════════"
echo "  🚀 INICIANDO DESPLIEGUE MANUAL (Bypass Runner)"
echo "══════════════════════════════════════════════════════════════"
echo "  Destino: $SERVER_USER@$SERVER_IP"

# 1. Empaquetar
echo ""
echo "📦 Empaquetando código local..."
rm -f deploy.tar.gz
tar --exclude='.git' \
    --exclude='.gitea' \
    --exclude='.idea' \
    --exclude='target' \
    --exclude='test/node_modules' \
    --exclude='deploy.tar.gz' \
    -czf deploy.tar.gz .

# 2. Subir
echo "📤 Subiendo archivo (SCP)..."
scp -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null deploy.tar.gz $SERVER_USER@$SERVER_IP:$DEPLOY_PATH/

if [ $? -ne 0 ]; then
    echo "❌ Fallo al subir archivos. Verifica tu acceso SSH."
    exit 1
fi

# 3. Ejecutar comandos remotos
echo "🔧 Ejecutando construcción en servidor..."
ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null $SERVER_USER@$SERVER_IP << 'EOF'
    set -e
    cd ~/p2p-signaling
    
    echo "📂 Descomprimiendo..."
    tar -xzf deploy.tar.gz && rm deploy.tar.gz
    
    echo "🏗️ Construyendo Docker (SIN CACHÉ)..."
    docker build --no-cache -t p2p-signaling:latest -f back/Dockerfile back/
    
    echo "🛑 Reiniciando servicios..."
    # Limpieza previa de versiones antiguas
    docker compose -f docker-compose.yml down 2>/dev/null || true
    
    cd infra
    docker compose down
    docker compose up -d
    
    echo "🔍 Estado:"
    docker compose ps
EOF

# 4. Limpieza local
rm deploy.tar.gz

echo ""
echo "══════════════════════════════════════════════════════════════"
echo "  ✅ DESPLIEGUE COMPLETADO"
echo "══════════════════════════════════════════════════════════════"
