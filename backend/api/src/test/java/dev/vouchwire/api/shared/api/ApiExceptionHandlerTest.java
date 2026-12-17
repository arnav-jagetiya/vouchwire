package dev.vouchwire.api.shared.api;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.is;
import static org.hamcrest.Matchers.not;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.http.converter.json.Jackson2ObjectMapperBuilder;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

class ApiExceptionHandlerTest {

  private MockMvc mockMvc;

  @BeforeEach
  void setUp() {
    ObjectMapper objectMapper =
        Jackson2ObjectMapperBuilder.json().failOnUnknownProperties(true).build();
    mockMvc =
        MockMvcBuilders.standaloneSetup(new ProbeController())
            .setControllerAdvice(new ApiExceptionHandler())
            .setMessageConverters(new MappingJackson2HttpMessageConverter(objectMapper))
            .build();
  }

  @Test
  void validationReturnsAllActionableFieldsInCanonicalEnvelope() throws Exception {
    mockMvc
        .perform(
            post("/api/v1/probe")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"\",\"count\":0}"))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.error.code", is("VALIDATION_ERROR")))
        .andExpect(jsonPath("$.error.correlationId").isString())
        .andExpect(jsonPath("$.error.details.length()", is(2)))
        .andExpect(jsonPath("$.error.details[0].field").isString())
        .andExpect(jsonPath("$.error.details[0].reason").isString());
  }

  @Test
  void unknownFieldsAreRejectedWithoutEchoingInput() throws Exception {
    mockMvc
        .perform(
            post("/api/v1/probe")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"VOUCHWIRE\",\"role\":\"ADMIN\"}"))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.error.code", is("MALFORMED_REQUEST")))
        .andExpect(jsonPath("$.error.message", not(containsString("ADMIN"))))
        .andExpect(jsonPath("$.error.details").doesNotExist());
  }

  @Test
  void malformedJsonUsesSafeBadRequestResponse() throws Exception {
    mockMvc
        .perform(
            post("/api/v1/probe").contentType(MediaType.APPLICATION_JSON).content("{\"name\":"))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.error.code", is("MALFORMED_REQUEST")));
  }

  @Test
  void parameterTypeMismatchIdentifiesField() throws Exception {
    mockMvc
        .perform(get("/api/v1/probe/not-a-number"))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.error.code", is("INVALID_PARAMETER")))
        .andExpect(jsonPath("$.error.details[0].field", is("id")));
  }

  @Test
  void unexpectedFailureDoesNotLeakInternalDetails() throws Exception {
    mockMvc
        .perform(get("/api/v1/probe/failure"))
        .andExpect(status().isInternalServerError())
        .andExpect(jsonPath("$.error.code", is("INTERNAL_ERROR")))
        .andExpect(jsonPath("$.error.message", not(containsString("sensitive internal detail"))))
        .andExpect(jsonPath("$.error.stackTrace").doesNotExist());
  }

  @RestController
  static class ProbeController {

    @PostMapping("/api/v1/probe")
    String create(@Valid @RequestBody ProbeRequest request) {
      return request.name();
    }

    @GetMapping("/api/v1/probe/{id}")
    String read(@PathVariable Long id) {
      return Long.toString(id);
    }

    @GetMapping("/api/v1/probe/failure")
    String failure() {
      throw new IllegalStateException("sensitive internal detail");
    }
  }

  record ProbeRequest(
      @NotBlank(message = "must not be blank") @Size(max = 40) String name,
      @Min(1) @Max(10) Integer count) {}
}
