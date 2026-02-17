#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════════════
# P2P Signaling Server - Run Script
# ═══════════════════════════════════════════════════════════════════════════════

set -e

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

echo -e "${GREEN}═══════════════════════════════════════════════════════════════${NC}"
echo -e "${GREEN}  P2P Signaling Server - Ultra Low Latency Edition              ${NC}"
echo -e "${GREEN}═══════════════════════════════════════════════════════════════${NC}"
echo ""

# Check Java version
echo -e "${YELLOW}Checking Java version...${NC}"
JAVA_VERSION=$(java -version 2>&1 | head -1 | cut -d'"' -f2 | cut -d'.' -f1)
echo "Java version: $JAVA_VERSION"

if [ "$JAVA_VERSION" -lt 25 ]; then
    echo -e "${RED}ERROR: Java 25+ is required. Current version: $JAVA_VERSION${NC}"
    echo "Please install Java 25 or later."
    exit 1
fi

# Build if needed
if [ ! -f "back/target/signaling-server-1.0.0.jar" ]; then
    echo -e "${YELLOW}Building project...${NC}"
    mvn -f back/pom.xml clean package -DskipTests -q
fi

# JVM flags for ultra-low latency
JVM_OPTS=(
    "--enable-preview"
    "-XX:+UseZGC"
    "-XX:+ZGenerational"
    "-Xms256m"
    "-Xmx512m"
    "-XX:+AlwaysPreTouch"
    "-XX:+UseStringDeduplication"
    "-Djdk.virtualThreadScheduler.parallelism=0"
    "-Djava.util.logging.config.file=back/src/main/resources/logging.properties"
)

# Port configuration
PORT=${SERVER_PORT:-8080}

echo ""
echo -e "${GREEN}Starting server with ZGC Generational + Virtual Threads...${NC}"
echo -e "Port: ${PORT}"
echo -e "JVM: ${JVM_OPTS[*]}"
echo ""

# Run the server
exec java "${JVM_OPTS[@]}" -Dserver.port="$PORT" -jar back/target/signaling-server-1.0.0.jar

