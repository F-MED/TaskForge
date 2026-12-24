FROM node:24-bookworm-slim AS web
WORKDIR /web
COPY package*.json ./
RUN npm ci --ignore-scripts
COPY client client
COPY public public
COPY index.html tsconfig.json vite.config.ts ./
RUN npm run build

FROM maven:3.10.2-eclipse-temurin-27 AS build
WORKDIR /app
COPY pom.xml .
COPY src src
COPY --from=web /web/dist dist
RUN mvn -B -ntp -DskipTests package

FROM eclipse-temurin:17-jre-jammy
WORKDIR /srv/taskforge
COPY --from=build /app/target/taskforge.jar app.jar
USER 10001:10001
ENTRYPOINT ["java", "-XX:ActiveProcessorCount=2", "-Xmx256m", "-jar", "app.jar"]
