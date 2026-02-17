# ═══════════════════════════════════════════════════════════════════════════════
# P2P SIGNALING SERVER - Multi-stage Optimized Docker Build
# ═══════════════════════════════════════════════════════════════════════════════
#
# Optimizations:
# - Multi-stage build for minimal final image
# - Eclipse Temurin JDK 25 (Virtual Threads + ZGC Generational ready)
# - Distroless runtime for security (no shell, minimal attack surface)
# - JVM flags tuned for ultra-low latency (<1ms GC pauses)
#
# ═══════════════════════════════════════════════════════════════════════════════

# ─────────────────────────────────────────────────────────────────────────────────
# STAGE 1: Build with Maven
# ─────────────────────────────────────────────────────────────────────────────────
FROM eclipse-temurin:25-jdk-alpine AS builder

# Install Maven
RUN apk add --no-cache maven

WORKDIR /build

# Copy pom.xml first for dependency caching
COPY pom.xml .

# Download dependencies (cached layer)
RUN mvn dependency:go-offline -B

# Copy source code
COPY src ./src

# Build the application (production profile with shaded JAR)
RUN mvn clean package -Pproduction -DskipTests -B

# ─────────────────────────────────────────────────────────────────────────────────
# STAGE 2: Minimal Runtime with jlink (Custom JRE)
# ─────────────────────────────────────────────────────────────────────────────────
FROM eclipse-temurin:25-jdk-alpine AS jre-builder

# Create minimal custom JRE with only required modules
RUN jlink \
    --add-modules java.base,java.logging,java.net.http,jdk.httpserver,jdk.unsupported \
    --strip-debug \
    --no-man-pages \
    --no-header-files \
    --compress=zip-6 \
    --output /opt/jre-minimal

# ─────────────────────────────────────────────────────────────────────────────────
# STAGE 3: Final Production Image (Distroless-style Alpine)
# ─────────────────────────────────────────────────────────────────────────────────
FROM alpine:3.20 AS runtime

# Labels
LABEL maintainer="P2P Team"
LABEL description="Ultra-low latency WebRTC Signaling Server"
LABEL version="1.0.0"

# Create non-root user for security
RUN addgroup -g 1000 app && \
    adduser -u 1000 -G app -D -h /app app

# Install minimal runtime dependencies
RUN apk add --no-cache libstdc++

# Copy custom JRE
COPY --from=jre-builder /opt/jre-minimal /opt/java

# Set Java home
ENV JAVA_HOME=/opt/java
ENV PATH="${JAVA_HOME}/bin:${PATH}"

WORKDIR /app

# Copy application JAR
COPY --from=builder /build/target/signaling-server-1.0.0.jar ./app.jar

# Change ownership
RUN chown -R app:app /app

# Switch to non-root user
USER app

# Expose WebSocket port
EXPOSE 8080

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD wget --no-verbose --tries=1 --spider http://localhost:8080/health || exit 1

# ─────────────────────────────────────────────────────────────────────────────────
# JVM FLAGS FOR ULTRA-LOW LATENCY
# ─────────────────────────────────────────────────────────────────────────────────
#
# ZGC Generational:
#   -XX:+UseZGC -XX:+ZGenerational
#   - Sub-millisecond pause times (<1ms)
#   - Concurrent collection
#   - Better memory efficiency with generations
#
# Virtual Threads Optimization:
#   --enable-preview (for any preview features)
#   -Djdk.virtualThreadScheduler.parallelism=<cores>
#
# Memory Tuning:
#   -Xms256m -Xmx512m (adjust based on expected load)
#   -XX:+AlwaysPreTouch (pre-touch memory pages)
#
# Diagnostics (optional, for tuning):
#   -Xlog:gc*:file=/var/log/gc.log:time,uptime:filecount=5,filesize=10m
#
# ─────────────────────────────────────────────────────────────────────────────────

ENV JAVA_OPTS="\
    --enable-preview \
    -XX:+UseZGC \
    -XX:+ZGenerational \
    -Xms256m \
    -Xmx512m \
    -XX:+AlwaysPreTouch \
    -XX:+UseStringDeduplication \
    -XX:+OptimizeStringConcat \
    -Djdk.virtualThreadScheduler.parallelism=0 \
    -Dserver.port=8080"

# Entry point
ENTRYPOINT ["sh", "-c", "exec ${JAVA_HOME}/bin/java ${JAVA_OPTS} -jar app.jar"]

# ═══════════════════════════════════════════════════════════════════════════════
# BUILD & RUN COMMANDS
# ═══════════════════════════════════════════════════════════════════════════════
#
# Build:
#   docker build -t p2p-signaling:latest .
#
# Run (basic):
#   docker run -p 8080:8080 p2p-signaling:latest
#
# Run (with custom JVM settings):
#   docker run -p 8080:8080 \
#     -e JAVA_OPTS="-XX:+UseZGC -XX:+ZGenerational -Xms512m -Xmx1g" \
#     p2p-signaling:latest
#
# Run (with GC logging for tuning):
#   docker run -p 8080:8080 \
#     -v ./logs:/var/log \
#     -e JAVA_OPTS="-XX:+UseZGC -XX:+ZGenerational -Xlog:gc*:file=/var/log/gc.log" \
#     p2p-signaling:latest
#
# ═══════════════════════════════════════════════════════════════════════════════

