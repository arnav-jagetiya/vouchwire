FROM maven:3.9.16-eclipse-temurin-21 AS build
WORKDIR /workspace

# Install unchanged production modules locally inside the isolated demo image build ONLY.
# Production builds (backend/Dockerfile) never include or reference demo/.
COPY backend/pom.xml backend/pom.xml
COPY backend/core/pom.xml backend/core/pom.xml
COPY backend/api/pom.xml backend/api/pom.xml
COPY backend/delivery-worker/pom.xml backend/delivery-worker/pom.xml
COPY backend/core/src backend/core/src
COPY backend/api/src backend/api/src
COPY backend/delivery-worker/src backend/delivery-worker/src
RUN mvn -B -ntp -f backend/pom.xml -DskipTests -Dspotless.check.skip=true -Dspring-boot.repackage.skip=true install

COPY demo/seeder demo/seeder
COPY demo/runtime demo/runtime
RUN mvn -B -ntp -f demo/seeder/pom.xml -DskipTests install
RUN mvn -B -ntp -f demo/runtime/pom.xml -DskipTests package

FROM eclipse-temurin:21-jre-alpine
RUN apk add --no-cache curl
WORKDIR /app
COPY --from=build /workspace/demo/runtime/target/vouchwire-demo-runtime-*.jar /app/vouchwire-demo-runtime.jar
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "/app/vouchwire-demo-runtime.jar"]
