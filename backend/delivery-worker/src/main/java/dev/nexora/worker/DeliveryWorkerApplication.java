package dev.nexora.worker;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.autoconfigure.SpringBootApplication;

@SpringBootApplication
public class DeliveryWorkerApplication {

  public static void main(String[] args) throws InterruptedException {
    SpringApplication application = new SpringApplication(DeliveryWorkerApplication.class);
    application.setWebApplicationType(WebApplicationType.NONE);
    application.run(args);
    Thread.currentThread().join();
  }
}
