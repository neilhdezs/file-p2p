#!/bin/bash
# ═══════════════════════════════════════════════════════════════════════════════
# Script de configuración inicial del servidor
# ═══════════════════════════════════════════════════════════════════════════════
#
# Ejecuta este script EN EL SERVIDOR (192.168.1.24) para prepararlo.
#
# Uso:
#   curl -fsSL http://TU_GITEA/raw/setup-server.sh | bash
#   # o copia y ejecuta manualmente
#
# ═══════════════════════════════════════════════════════════════════════════════

set -e

echo "═══════════════════════════════════════════════════════════════"
echo "  Configurando servidor para P2P Signaling"
echo "═══════════════════════════════════════════════════════════════"
echo ""

# 1. Crear directorio
echo "📁 Creando directorio /opt/p2p-signaling..."
mkdir -p /opt/p2p-signaling
echo "   ✅ OK"

# 2. Verificar Docker
echo ""
echo "🐳 Verificando Docker..."
if command -v docker &> /dev/null; then
    docker --version
    echo "   ✅ Docker instalado"
else
    echo "   ❌ Docker NO está instalado"
    echo "   Instálalo con: curl -fsSL https://get.docker.com | sh"
    exit 1
fi

# 3. Verificar Docker Compose
echo ""
echo "🐳 Verificando Docker Compose..."
if docker compose version &> /dev/null; then
    docker compose version
    echo "   ✅ Docker Compose instalado"
else
    echo "   ❌ Docker Compose NO está instalado"
    exit 1
fi

# 4. Verificar que podemos recibir SSH
echo ""
echo "🔑 Verificando SSH..."
if [ -f ~/.ssh/authorized_keys ]; then
    echo "   ✅ authorized_keys existe"
else
    echo "   ⚠️  No hay authorized_keys - necesitas añadir tu clave pública"
    echo "   Ejecuta desde tu máquina: ssh-copy-id root@192.168.1.24"
fi

echo ""
echo "═══════════════════════════════════════════════════════════════"
echo "  ✅ Servidor listo"
echo "═══════════════════════════════════════════════════════════════"
echo ""
echo "Ahora necesitas:"
echo ""
echo "1. Configurar el secret DEPLOY_SSH_KEY en Gitea:"
echo "   - Ve a tu repo → Settings → Secrets → New Secret"
echo "   - Nombre: DEPLOY_SSH_KEY"
echo "   - Valor: tu clave SSH privada"
echo ""
echo "2. Hacer push a Gitea:"
echo "   git push gitea main"
echo ""
echo "3. La aplicación estará disponible en:"
echo "   - Frontend: http://192.168.1.24:5080"
echo "   - Backend:  http://192.168.1.24:5100/health"
echo ""

