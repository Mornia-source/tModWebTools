package org.example.tmodloadertools.page;

import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 本站教程清单：classpath:/static/trtools/tutorials.json。
 * 每项 slug 对应一个独立的静态教程站点：文件放在 static/{slug}/，通过 /{slug}/ 访问（index.html 为入口）。
 */
@Component
public class TutorialRegistry {

    private static final String RESOURCE = "static/trtools/tutorials.json";
    private static final Pattern ENTRY = Pattern.compile("\\{\\s*\"slug\"\\s*:\\s*\"([a-z0-9-]+)\"\\s*}");

    private final List<String> slugs;

    public TutorialRegistry() {
        String json;
        try {
            json = new String(new ClassPathResource(RESOURCE).getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new UncheckedIOException("无法读取教程清单 " + RESOURCE, e);
        }
        List<String> list = new ArrayList<>();
        Matcher m = ENTRY.matcher(json);
        while (m.find()) {
            list.add(m.group(1));
        }
        slugs = Collections.unmodifiableList(list);
    }

    public List<String> slugs() {
        return slugs;
    }

    public boolean has(String slug) {
        return slugs.contains(slug);
    }
}
