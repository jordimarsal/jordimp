package net.jordimp.status.web;

import jakarta.servlet.FilterChain;
import net.jordimp.status.config.AppProperties;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * The container runs under the /status context path (Cloudflare does not strip
 * the public prefix), so the protected set must be matched on the path inside
 * the context: comparing the raw requestURI would leave the API unthrottled in
 * production while the in-process tests, which run at the root, stayed green.
 */
class RateLimitFilterTest {

    private static final int LIMIT = 2;

    private static AppProperties props() {
        return new AppProperties(1000, 15, LIMIT, List.of("https://jordimp.net"), 10, "/tmp/pool.jsonl");
    }

    private static MockHttpServletRequest request(String requestUri, String contextPath, String servletPath) {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", requestUri);
        request.setContextPath(contextPath);
        request.setServletPath(servletPath);
        request.addHeader("CF-Connecting-IP", "198.51.100.9");
        return request;
    }

    private static int hit(RateLimitFilter filter, MockHttpServletRequest request) throws Exception {
        MockHttpServletResponse response = new MockHttpServletResponse();
        FilterChain chain = (req, res) -> { };
        filter.doFilter(request, response, chain);
        return response.getStatus();
    }

    @Test
    void throttlesUnderTheDeployedContextPath() throws Exception {
        RateLimitFilter filter = new RateLimitFilter(props());

        for (int i = 0; i < LIMIT; i++) {
            assertThat(hit(filter, request("/status/api/fleet", "/status", "/api/fleet")))
                    .as("request %d must pass", i + 1)
                    .isEqualTo(200);
        }

        MockHttpServletResponse response = new MockHttpServletResponse();
        filter.doFilter(request("/status/api/fleet", "/status", "/api/fleet"), response, (req, res) -> { });

        assertThat(response.getStatus()).isEqualTo(429);
        assertThat(response.getHeader("Retry-After")).isNotNull();
        assertThat(response.getContentType()).startsWith("application/problem+json");
    }

    @Test
    void throttlesAtTheRootMountToo() throws Exception {
        RateLimitFilter filter = new RateLimitFilter(props());

        for (int i = 0; i < LIMIT; i++) {
            assertThat(hit(filter, request("/api/health", "", "/api/health"))).isEqualTo(200);
        }

        assertThat(hit(filter, request("/api/health", "", "/api/health"))).isEqualTo(429);
    }

    @Test
    void ignoresPathsOutsideTheProtectedSet() throws Exception {
        RateLimitFilter filter = new RateLimitFilter(props());

        for (int i = 0; i < LIMIT * 3; i++) {
            assertThat(hit(filter, request("/status/actuator/health", "/status", "/actuator/health")))
                    .isEqualTo(200);
        }
    }
}
