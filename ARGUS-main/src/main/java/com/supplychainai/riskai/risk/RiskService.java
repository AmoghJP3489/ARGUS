package com.supplychainai.riskai.risk;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.ai.chat.client.ChatClient;
import org.springframework.ai.document.Document;
import org.springframework.ai.embedding.EmbeddingModel;
import org.springframework.ai.transformer.splitter.TokenTextSplitter;
import org.springframework.ai.vectorstore.pgvector.PgVectorStore;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.core.io.Resource;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.supplychainai.riskai.news.RssAsyncService;
import com.supplychainai.riskai.risk.internal.ArticlesDTO;
import com.supplychainai.riskai.risk.internal.DSU;
import com.supplychainai.riskai.risk.internal.EmbeddingService;
import com.supplychainai.riskai.risk.internal.RiskAggregator;
import com.supplychainai.riskai.shared.RedisService;
import com.supplychainai.riskai.supplier.Supplier;
import com.supplychainai.riskai.supplier.SupplierRepository;

@Service
public class RiskService {

    private static final Logger log = LoggerFactory.getLogger(RiskService.class);
    private static final String DEFAULT_DESTINATION = "Bangalore, India";
    private static final String DEFAULT_TRANSPORT = "sea, road";
    private static final int MAX_QUERIES = 10;
    private static final Duration ARTICLES_CACHE_TTL = Duration.ofMinutes(5);
    private static final Pattern REPEATED_WORD_PATTERN = Pattern.compile("\\b(\\w+)(\\s+\\1)+\\b", Pattern.CASE_INSENSITIVE);

    private record CachedArticles(List<Document> articles, Instant expiresAt) {}

    private final Map<String, CachedArticles> articlesCache = new ConcurrentHashMap<>();

    /**
     * Upper bound on model calls per assessment. Each article costs one local-model call (minutes on
     * a laptop), so the default is a demo-sized sample rather than every deduplicated article.
     */
    @Value("${app.risk.max-articles:3}")
    public int maxArticlesPerAssessment = 3;

    private final EmbeddingModel embeddingModel;
    private final EmbeddingService embeddingService;
    private final RiskAggregator riskAggregator;
    private final PgVectorStore pgVectorStore;
    private final RssAsyncService rssAsyncService;
    private final ChatClient chatClient;
    private final RedisService redisService;
    private final SupplierRepository supplierRepository;
    private final ApplicationEventPublisher eventPublisher;
    private final ObjectMapper objectMapper;

    private Response response;

    public RiskService(
            RedisService redisService,
            ChatClient.Builder chatClient,
            RssAsyncService rssAsyncService,
            PgVectorStore pgVectorStore,
            EmbeddingModel embeddingModel,
            EmbeddingService embeddingService,
            RiskAggregator riskAggregator,
            SupplierRepository supplierRepository,
            ApplicationEventPublisher eventPublisher,
            ObjectMapper objectMapper) {
        this.redisService = redisService;
        this.chatClient = chatClient.build();
        this.rssAsyncService = rssAsyncService;
        this.pgVectorStore = pgVectorStore;
        this.embeddingModel = embeddingModel;
        this.embeddingService = embeddingService;
        this.riskAggregator = riskAggregator;
        this.supplierRepository = supplierRepository;
        this.eventPublisher = eventPublisher;
        this.objectMapper = objectMapper;
    }

    @Value("classpath:prompts/searchquerydemo.st")
    public Resource queryprompt;

    @Value("classpath:prompts/riskanalysis.st")
    public Resource riskPrompt;

    public record Query(String query) {}
    public record Response(List<Query> queries) {}

    private record SupplierProfile(
            String cacheKey,
            String supplierName,
            String supplierLocation,
            String goods,
            String destination,
            String transport
    ) {}

    public List<Document> fetch() {
        return fetch(null);
    }

    public List<Document> fetch(Long supplierId) {
        return fetch(supplierId, Clock.systemUTC());
    }

    public List<Document> fetch(Long supplierId, Clock clock) {
        SupplierProfile profile = resolveSupplierProfile(supplierId);
        String cacheKey = buildArticlesCacheKey(profile);
        Instant now = clock.instant();

        CachedArticles cached = articlesCache.get(cacheKey);
        if (cached != null && cached.expiresAt().isAfter(now)) {
            log.info("Reusing {} cached deduplicated articles for supplier profile {}",
                    cached.articles().size(), profile.cacheKey());
            return cached.articles();
        }

        Response activeQueries = getQ(supplierId);

        List<CompletableFuture<List<Document>>> future = new ArrayList<>();
        for (Query query : activeQueries.queries()) {
            future.add(rssAsyncService.fetch(query.query()));
        }
        CompletableFuture<Void> allResults = CompletableFuture.allOf(future.toArray(new CompletableFuture[0]));
        allResults.join();

        List<Document> documents = future.stream().map(CompletableFuture::join).flatMap(List::stream).toList();
        if (documents.isEmpty()) {
            articlesCache.put(cacheKey, new CachedArticles(List.of(), now.plus(ARTICLES_CACHE_TTL)));
            return List.of();
        }
        List<Document> currDocuments = documents;

        TokenTextSplitter textSplitter = TokenTextSplitter.builder().build();
        List<Document> chunkDoc = textSplitter.apply(documents);
        pgVectorStore.add(chunkDoc);

        List<float[]> embeddings = new ArrayList<>();
        List<ArticlesDTO> aDtos = new ArrayList<>();
        for (Document docs : currDocuments) {
            float[] embeds = embeddingModel.embed(docs.getText());
            embeddings.add(embeds);
            ArticlesDTO articlesDTO = new ArticlesDTO();
            articlesDTO.setArticleId(docs.getId());
            articlesDTO.setArticleText(docs.getText());
            articlesDTO.setArticleEmbeddings(embeds);
            aDtos.add(articlesDTO);
        }

        DSU dsu = new DSU(embeddings.size());
        for (int i = 0; i < embeddings.size(); i++) {
            for (int j = i + 1; j < embeddings.size(); j++) {
                double similarity = embeddingService.cosineSimalarity(
                        aDtos.get(i).getArticleEmbeddings(),
                        aDtos.get(j).getArticleEmbeddings());
                if (similarity > 0.7669) {
                    dsu.union(i, j);
                }
            }
        }

        Map<Integer, List<Document>> eventMap = new HashMap<>();
        for (int i = 0; i < currDocuments.size(); i++) {
            int root = dsu.find(i);
            eventMap.computeIfAbsent(root, k -> new ArrayList<>()).add(currDocuments.get(i));
        }

        List<Document> multi = new ArrayList<>();
        for (List<Document> group : eventMap.values()) {
            multi.add(group.get(0));
        }

        List<Document> immutable = List.copyOf(multi);
        articlesCache.put(cacheKey, new CachedArticles(immutable, now.plus(ARTICLES_CACHE_TTL)));
        return immutable;
    }

    private static String buildArticlesCacheKey(SupplierProfile profile) {
        return profile.cacheKey() + "|" + profile.supplierLocation() + "|" + profile.goods();
    }

    public Response getQ() {
        return getQ(null);
    }

    public Response getQ(Long supplierId) {
        SupplierProfile profile = resolveSupplierProfile(supplierId);
        String redisKey = "qwenResponse:" + profile.cacheKey() + ":"
                + Integer.toHexString((profile.supplierLocation() + "|" + profile.goods()).hashCode());

        response = redisService.get(redisKey, Response.class);
        if (response == null) {
            QueryResponse queryResponse = chatClient.prompt()
                    .user(u -> u
                            .param("supplierName", profile.supplierName())
                            .param("supplierLocation", profile.supplierLocation())
                            .param("goods", profile.goods())
                            .param("destination", profile.destination())
                            .param("transport", profile.transport())
                            .text(queryprompt))
                    .call()
                    .entity(QueryResponse.class);
            if (queryResponse != null && queryResponse.queries() != null) {
                response = new Response(normalizeAndDeduplicateQueries(
                        queryResponse.queries().stream().map(Query::new).toList()));
            } else {
                response = new Response(List.of());
            }
            try {
                String json = objectMapper.writeValueAsString(response);
                redisService.set(redisKey, json, 60L);
            } catch (Exception ex) {
                log.warn("Failed to cache {} in Redis: {}", redisKey, ex.getMessage());
            }
        } else if (response.queries() != null) {
            response = new Response(normalizeAndDeduplicateQueries(response.queries()));
        }
        return response;
    }

    public static List<Query> normalizeAndDeduplicateQueries(List<Query> rawQueries) {
        if (rawQueries == null || rawQueries.isEmpty()) {
            return List.of();
        }
        Set<String> seenLower = new LinkedHashSet<>();
        List<Query> cleaned = new ArrayList<>();
        for (Query q : rawQueries) {
            if (q == null || q.query() == null) {
                continue;
            }
            String collapsed = REPEATED_WORD_PATTERN.matcher(q.query().trim().replaceAll("\\s+", " "))
                    .replaceAll("$1")
                    .trim();
            if (collapsed.isEmpty()) {
                continue;
            }
            if (seenLower.add(collapsed.toLowerCase(Locale.ROOT))) {
                cleaned.add(new Query(collapsed));
                if (cleaned.size() >= MAX_QUERIES) {
                    break;
                }
            }
        }
        return List.copyOf(cleaned);
    }

    public List<RiskResponse> getRiskScore() {
        return getRiskScore(null);
    }

    public List<RiskResponse> getRiskScore(Long supplierId) {
        Supplier supplier = resolveSupplier(supplierId);
        SupplierProfile profile = toProfile(supplier);
        List<RiskResponse> responses = new ArrayList<>();
        List<Document> multi = fetch(supplierId);

        if (multi.isEmpty()) {
            log.info("No recent news articles found for supplier profile {}; leaving existing risk score unchanged",
                    profile.cacheKey());
            return List.of();
        }

        int analysed = Math.min(multi.size(), maxArticlesPerAssessment);
        if (multi.size() > analysed) {
            log.info("Analysing {} of {} deduplicated articles for supplier profile {}",
                    analysed, multi.size(), profile.cacheKey());
        }

        for (int i = 0; i < analysed; i++) {
            Document doc = multi.get(i);
            RiskResponse riskResponse = chatClient.prompt()
                    .system("You are an expert supply-chain risk assessment assistant.\n\n"
                            + "Analyze the provided information objectively and do not invent facts.\n"
                            + "Follow the user's instructions and required output format exactly.")
                    .user(u -> u
                            .param("supplierName", profile.supplierName())
                            .param("supplierLocation", profile.supplierLocation())
                            .param("goods", profile.goods())
                            .param("destination", profile.destination())
                            .param("transport", profile.transport())
                            .param("rssJson", doc.getText())
                            .text(riskPrompt))
                    .call()
                    .entity(RiskResponse.class);
            if (riskResponse != null) {
                responses.add(riskResponse);
            }
        }

        assignSupplierRisk(supplier, responses);
        eventPublisher.publishEvent(new RiskAssessmentCompletedEvent(responses.size()));
        return responses;
    }

    /**
     * Rolls the per-article assessments up into one supplier score and label and stores them on the
     * supplier row, so the aggregate is durable instead of being recomputed by each caller.
     */
    private void assignSupplierRisk(Supplier supplier, List<RiskResponse> responses) {
        if (supplier == null || supplier.getId() == null || responses.isEmpty()) {
            return;
        }
        RiskAggregator.SupplierRisk summary = riskAggregator.aggregate(responses);
        supplier.setRiskScore(summary.riskScore());
        supplier.setRiskLevel(summary.riskLevel());
        supplier.setRiskUpdatedAt(Instant.now());
        supplierRepository.save(supplier);
        log.info("Supplier [{}] risk updated: score={} level={} from {} articles (average {}, worst article '{}')",
                supplier.getId(), summary.riskScore(), summary.riskLevel(), summary.articleCount(),
                summary.averageScore(), summary.drivingArticleTitle());
    }

    private Supplier resolveSupplier(Long supplierId) {
        if (supplierId != null) {
            return supplierRepository.findById(supplierId)
                    .orElseThrow(() -> new IllegalArgumentException("Supplier not found: " + supplierId));
        }
        return supplierRepository.findAll().stream().findFirst().orElse(null);
    }

    private SupplierProfile resolveSupplierProfile(Long supplierId) {
        return toProfile(resolveSupplier(supplierId));
    }

    private SupplierProfile toProfile(Supplier supplier) {
        if (supplier == null) {
            return new SupplierProfile(
                    "default",
                    "Default Supplier",
                    "India",
                    "manufactured goods",
                    DEFAULT_DESTINATION,
                    DEFAULT_TRANSPORT
            );
        }

        String name = StringUtils.hasText(supplier.getName()) ? supplier.getName().trim() : "Supplier-" + supplier.getId();
        String location = StringUtils.hasText(supplier.getAddress()) ? supplier.getAddress().trim() : "Location not specified";
        String goods = StringUtils.hasText(supplier.getGoods()) ? supplier.getGoods().trim() : "General manufactured goods";

        return new SupplierProfile(
                String.valueOf(supplier.getId()),
                name,
                location,
                goods,
                DEFAULT_DESTINATION,
                DEFAULT_TRANSPORT
        );
    }
}
