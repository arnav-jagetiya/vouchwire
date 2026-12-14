package dev.vouchwire.api;

import java.util.Map;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.env.EnvironmentPostProcessor;
import org.springframework.core.Ordered;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.env.PropertySource;
import org.springframework.util.StringUtils;

/**
 * Provides a test-only AES encryption key above {@code application.yml}'s empty fallback when no
 * key was configured via env or inlined test properties, keeping {@code src/main/resources} free of
 * static defaults without shadowing {@code application.yml}.
 */
public final class TestEncryptionKeyEnvironmentPostProcessor
    implements EnvironmentPostProcessor, Ordered {

  private static final String KEY_PROP = "vouchwire.b0.secrets.encryption-key";
  private static final String INLINED = "Inlined Test Properties";

  @Override
  public int getOrder() {
    return Ordered.LOWEST_PRECEDENCE;
  }

  @Override
  public void postProcessEnvironment(
      ConfigurableEnvironment environment, SpringApplication application) {
    PropertySource<?> inlined = environment.getPropertySources().get(INLINED);
    if (inlined != null && inlined.containsProperty(KEY_PROP)) {
      return;
    }
    if (StringUtils.hasText(environment.getProperty(KEY_PROP))) {
      return;
    }
    MapPropertySource source =
        new MapPropertySource(
            "vouchwireTestSecretKey",
            Map.of(KEY_PROP, "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8="));
    if (inlined != null) {
      environment.getPropertySources().addAfter(INLINED, source);
    } else {
      environment.getPropertySources().addFirst(source);
    }
  }
}
