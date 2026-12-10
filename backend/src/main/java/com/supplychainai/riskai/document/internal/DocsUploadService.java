package com.supplychainai.riskai.document.internal;

import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Path;
import java.time.Instant;

import org.bson.types.ObjectId;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.core.io.Resource;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import com.supplychainai.riskai.document.DocumentMetadata;
import com.supplychainai.riskai.document.DocumentUploadedEvent;
import com.supplychainai.riskai.document.ExtractedDocumentFields;
import com.supplychainai.riskai.document.ExtractionStatus;

@Service
public class DocsUploadService {

    private static final Logger log = LoggerFactory.getLogger(DocsUploadService.class);

    private final DocsStorageService docsStorageService;
    private final DocumentRepository documentRepository;
    private final DocumentStorageProperties properties;
    private final ApplicationEventPublisher eventPublisher;

    public DocsUploadService(
            DocsStorageService docsStorageService,
            DocumentRepository documentRepository,
            DocumentStorageProperties properties,
            ApplicationEventPublisher eventPublisher) {
        this.docsStorageService = docsStorageService;
        this.documentRepository = documentRepository;
        this.properties = properties;
        this.eventPublisher = eventPublisher;
    }

    public DocumentMetadata uploadDocs(MultipartFile file, String ownerId, String ownerName) throws IOException {
        if (file.isEmpty() || !properties.allowedMimeTypes().contains(file.getContentType())) {
            throw new IllegalArgumentException("Invalid file type");
        }

        String storagePath;
        try (InputStream stream = file.getInputStream()) {
            storagePath = docsStorageService.storeDocs(stream, file.getOriginalFilename());
        }

        DocumentMetadata metadata = new DocumentMetadata(
                ObjectId.get(),
                file.getOriginalFilename(),
                storagePath,
                file.getContentType(),
                ownerId,
                ownerName,
                file.getSize(),
                Instant.now()
        );
        DocumentMetadata savedMetadata = documentRepository.save(metadata);

        Path storedFilePath = docsStorageService.resolvePath(storagePath);

        // Publish domain event to trigger asynchronous extraction in decoupled architecture
        log.info("Publishing DocumentUploadedEvent for docId: {}", savedMetadata.idd());
        eventPublisher.publishEvent(new DocumentUploadedEvent(
                savedMetadata.idd().toHexString(),
                savedMetadata.supplierId(),
                savedMetadata.supplierName(),
                savedMetadata.ogName(),
                storedFilePath
        ));

        return savedMetadata;
    }

    public void updateStatus(ObjectId docId, ExtractionStatus status) {
        documentRepository.findById(docId).ifPresent(existing -> {
            DocumentMetadata updated = existing.withStatus(status);
            documentRepository.save(updated);
        });
    }

    public void updateExtractedText(ObjectId docId, String extractedText, ExtractionStatus status) {
        documentRepository.findById(docId).ifPresent(existing -> {
            DocumentMetadata updated = existing.withExtractedText(extractedText, status);
            documentRepository.save(updated);
        });
    }

    public void updateExtractedContent(
            ObjectId docId,
            String extractedText,
            ExtractedDocumentFields extractedFields,
            ExtractionStatus status) {
        documentRepository.findById(docId).ifPresent(existing -> {
            DocumentMetadata updated = existing.withExtractedContent(extractedText, extractedFields, status);
            documentRepository.save(updated);
        });
    }

    public Resource downloadDocs(ObjectId objectId) throws FileNotFoundException {
        DocumentMetadata metadata = documentRepository.findById(objectId)
                .orElseThrow(() -> new FileNotFoundException("Document metadata not found"));
        return docsStorageService.loadAsResource(metadata.uuid());
    }

    public DocumentMetadata getDocumentMetadata(ObjectId objectId) throws FileNotFoundException {
        return documentRepository.findById(objectId)
                .orElseThrow(() -> new FileNotFoundException("Requested file not found"));
    }
}
