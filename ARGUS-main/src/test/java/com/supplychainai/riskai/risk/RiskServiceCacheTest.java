package com.supplychainai.riskai.risk;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.ai.chat.client.ChatClient;
import org.springframework.ai.document.Document;
import org.springframework.ai.embedding.EmbeddingModel;
import org.springframework.ai.vectorstore.pgvector.PgVectorStore;
import org.springframework.context.ApplicationEventPublisher;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.supplychainai.riskai.news.RssAsyncService;
import com.supplychainai.riskai.risk.RiskService.Query;
import com.supplychainai.riskai.risk.RiskService.Response;
import com.supplychainai.riskai.risk.internal.EmbeddingService;
import com.supplychainai.riskai.risk.internal.RiskAggregator;
import com.supplychainai.riskai.shared.RedisService;
import com.supplychainai.riskai.supplier.Supplier;
import com.supplychainai.riskai.supplier.SupplierRepository;

class RiskServiceCacheTest {

    @Test
    @DisplayName("fetch reuses 5-minute cache for same supplier/goods/address and misses when goods or address changes")
    void cachesPerSupplierGoodsAndAddress() {
        RedisService redisService = mock(RedisService.class);
        ChatClient.Builder chatClientBuilder = mock(ChatClient.Builder.class);
        when(chatClientBuilder.build()).thenReturn(mock(ChatClient.class));
        RssAsyncService rssAsyncService = mock(RssAsyncService.class);
        PgVectorStore pgVectorStore = mock(PgVectorStore.class);
        EmbeddingModel embeddingModel = mock(EmbeddingModel.class);
        SupplierRepository supplierRepository = mock(SupplierRepository.class);
        ApplicationEventPublisher eventPublisher = mock(ApplicationEventPublisher.class);

        Supplier supplier = new Supplier();
        supplier.setId(55L);
        supplier.setName("Tata Coffee Limited");
        supplier.setGoods("coffee beans");
        supplier.setAddress("Kodagu, Karnataka");
        when(supplierRepository.findById(55L)).thenReturn(Optional.of(supplier));

        when(redisService.get(anyString(), org.mockito.ArgumentMatchers.eq(Response.class)))
                .thenReturn(new Response(List.of(new Query("Kodagu coffee beans"))));

        Document doc = new Document("Coffee shipment update");
        when(rssAsyncService.fetch("Kodagu coffee beans"))
                .thenReturn(CompletableFuture.completedFuture(List.of(doc)));
        when(embeddingModel.embed(anyString())).thenReturn(new float[] { 1.0f, 0.0f });

        RiskService riskService = new RiskService(
                redisService,
                chatClientBuilder,
                rssAsyncService,
                pgVectorStore,
                embeddingModel,
                new EmbeddingService(),
                new RiskAggregator(),
                supplierRepository,
                eventPublisher,
                new ObjectMapper());

        Instant t0 = Instant.parse("2026-12-07T10:00:00Z");
        List<Document> first = riskService.fetch(55L, Clock.fixed(t0, ZoneOffset.UTC));
        assertEquals(1, first.size());
        verify(rssAsyncService, times(1)).fetch("Kodagu coffee beans");

        // 2 minutes later (within 5-minute TTL) -> cache hit
        List<Document> second = riskService.fetch(55L, Clock.fixed(t0.plusSeconds(120), ZoneOffset.UTC));
        assertEquals(1, second.size());
        verify(rssAsyncService, times(1)).fetch("Kodagu coffee beans");

        // Change goods -> cache miss
        supplier.setGoods("black pepper");
        riskService.fetch(55L, Clock.fixed(t0.plusSeconds(130), ZoneOffset.UTC));
        verify(rssAsyncService, times(2)).fetch("Kodagu coffee beans");

        // Change address -> cache miss
        supplier.setAddress("Idukki, Kerala");
        riskService.fetch(55L, Clock.fixed(t0.plusSeconds(140), ZoneOffset.UTC));
        verify(rssAsyncService, times(3)).fetch("Kodagu coffee beans");
    }
}
