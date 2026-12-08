package com.supplychainai.riskai.shared;

import java.util.Set;
import java.util.concurrent.TimeUnit;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.RedisTemplate;
import org.springframework.stereotype.Service;

import com.fasterxml.jackson.databind.ObjectMapper;

@Service
public class RedisService {

    private static final Logger log = LoggerFactory.getLogger(RedisService.class);

    private final RedisTemplate<String, Object> redisTemplate;
    private final ObjectMapper objectMapper;

    @SuppressWarnings("unchecked")
    public RedisService(RedisTemplate redisTemplate, ObjectMapper objectMapper) {
        this.redisTemplate = redisTemplate;
        this.objectMapper = objectMapper;
    }

    public void set(String key, String value, Long ttl) {
        try {
            redisTemplate.opsForValue().set(key, value, ttl, TimeUnit.MINUTES);
        } catch (Exception e) {
            log.warn("Cannot add data to redis with TTL, falling back: {}", e.getMessage());
            redisTemplate.opsForValue().set(key, value);
        }
    }

    public <T> T get(String key, Class<T> responseClass) {
        Object object = redisTemplate.opsForValue().get(key);
        if (object == null) {
            return null;
        }
        try {
            return objectMapper.readValue(object.toString(), responseClass);
        } catch (Exception e) {
            log.error("Error while getting response from redis for key {}: {}", key, e.getMessage());
            return null;
        }
    }

    public void delete(String key) {
        try {
            redisTemplate.delete(key);
        } catch (Exception e) {
            log.warn("Failed to delete redis key {}: {}", key, e.getMessage());
        }
    }

    public void deleteByPattern(String pattern) {
        try {
            Set<String> keys = redisTemplate.keys(pattern);
            if (keys != null && !keys.isEmpty()) {
                redisTemplate.delete(keys);
            }
        } catch (Exception e) {
            log.warn("Failed to delete redis keys matching {}: {}", pattern, e.getMessage());
        }
    }
}
