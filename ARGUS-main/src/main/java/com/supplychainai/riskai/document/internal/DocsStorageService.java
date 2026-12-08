package com.supplychainai.riskai.document.internal;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardOpenOption;
import java.time.LocalDate;
import java.util.UUID;

import org.springframework.core.io.Resource;
import org.springframework.core.io.UrlResource;
import org.springframework.stereotype.Service;
import org.springframework.util.StreamUtils;

@Service
public class DocsStorageService {

    private final DocumentStorageProperties properties;
    private final Path rootPath;

    public DocsStorageService(DocumentStorageProperties properties) {
        this.properties = properties;
        this.rootPath = Paths.get(properties.basePath());
    }

    public String storeDocs(InputStream inputStream, String ogName) throws IOException {
        LocalDate today = LocalDate.now();
        Path dateDir = rootPath.resolve(
            today.getYear() + File.separator +
            String.format("%02d", today.getMonthValue()) + File.separator +
            String.format("%02d", today.getDayOfMonth())
        );
        String ext = getExtension(ogName);
        String uuid = UUID.randomUUID() + (ext.isEmpty() ? "" : "." + ext);
        Path filePath = dateDir.resolve(uuid);
        Files.createDirectories(dateDir);

        try (OutputStream outputStream = Files.newOutputStream(filePath, StandardOpenOption.CREATE_NEW)) {
            StreamUtils.copy(inputStream, outputStream);
        }
        return rootPath.relativize(filePath).toString();
    }

    private String getExtension(String filename) {
        if (filename == null) return "";
        int lastIndex = filename.lastIndexOf(".");
        return (lastIndex == -1) ? "" : filename.substring(lastIndex + 1);
    }

    public Resource loadAsResource(String relativePath) throws FileNotFoundException {
        try {
            Path filePath = rootPath.resolve(relativePath).normalize();
            if (!filePath.startsWith(rootPath)) {
                throw new SecurityException("Cannot access file outside root directory");
            }
            Resource resource = new UrlResource(filePath.toUri());
            if (resource.exists() && resource.isReadable()) {
                return resource;
            } else {
                throw new FileNotFoundException("File not found or not readable: " + relativePath);
            }
        } catch (Exception ex) {
            throw new FileNotFoundException("File not found: " + relativePath);
        }
    }

    public Path resolvePath(String relativePath) {
        return rootPath.resolve(relativePath).normalize();
    }
}
