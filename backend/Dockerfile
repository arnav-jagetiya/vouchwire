FROM maven:3.9.16-eclipse-temurin-21 AS build
WORKDIR /workspace

COPY pom.xml ./
COPY core/pom.xml core/pom.xml
COPY api/pom.xml api/pom.xml
COPY delivery-worker/pom.xml delivery-worker/pom.xml
RUN mvn -B -ntp -DskipTests dependency:go-offline

COPY core/src core/src
COPY api/src api/src
COPY delivery-worker/src delivery-worker/src
ARG APP_MODULE=api
RUN mvn -B -ntp -DskipTests -pl ${APP_MODULE} -am package

FROM eclipse-temurin:21-jre-alpine
RUN apk add --no-cache curl
WORKDIR /app
ARG APP_MODULE=api
COPY --from=build /workspace/${APP_MODULE}/target/*.jar /app/vouchwire.jar
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "/app/vouchwire.jar"]
