# syntax=docker/dockerfile:1

FROM eclipse-temurin:21-jdk-jammy AS builder

WORKDIR /app

# Copy Maven wrapper and POM first to cache dependency downloads
COPY mvnw pom.xml ./
COPY .mvn .mvn

RUN sed -i 's/\r$//' mvnw && chmod +x mvnw
RUN ./mvnw dependency:go-offline -B

# Copy application source and build fat JAR
COPY src src
RUN ./mvnw package -DskipTests -B

FROM eclipse-temurin:21-jre-jammy AS runtime

WORKDIR /app

# Install fontconfig & DejaVu fonts required by PDFBox PDFRenderer (Java AWT) and curl for healthchecks
RUN apt-get update && apt-get install -y --no-install-recommends \
    fontconfig \
    fonts-dejavu-core \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Create non-root user and writable upload storage directory
RUN groupadd --system argus \
    && useradd --system --gid argus --create-home argus \
    && mkdir -p /app/data/uploads \
    && chown -R argus:argus /app

COPY --from=builder --chown=argus:argus /app/target/riskai-*.jar /app/app.jar

USER argus

EXPOSE 8080

ENTRYPOINT ["java", "-jar", "/app/app.jar"]
