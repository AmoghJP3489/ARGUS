package com.supplychainai.riskai.document.internal;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardOpenOption;
import java.time.LocalDate;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

import org.springframework.core.io.Resource;
import org.springframework.core.io.UrlResource;
import org.springframework.stereotype.Service;
import org.springframework.util.StreamUtils;

@Service
public class DocsStorageService {

    private static final String DEFAULT_STORAGE_PATH = "./data/uploads";
    private static final Pattern SAFE_EXTENSION_PATTERN = Pattern.compile("^[a-z0-9]{1,10}$");
    private static final Set<String> ALLOWED_STORAGE_EXTENSIONS = Set.of(
            "pdf", "doc", "docx", "png", "jpg", "jpeg", "webp"
    );

    private final DocumentStorageProperties properties;
    private final Path rootPath;

    public DocsStorageService(DocumentStorageProperties properties) {
        this.properties = properties;
        String configuredPath = (properties.basePath() == null || properties.basePath().isBlank())
                ? DEFAULT_STORAGE_PATH
                : properties.basePath().trim();
        this.rootPath = Paths.get(configuredPath).toAbsolutePath().normalize();
        try {
            Files.createDirectories(this.rootPath);
        } catch (IOException ex) {
            throw new UncheckedIOException("Failed to create document storage directory: " + this.rootPath, ex);
        }
        if (!Files.isDirectory(this.rootPath) || !Files.isWritable(this.rootPath)) {
            throw new IllegalStateException("Document storage directory is not writable: " + this.rootPath);
        }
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
        Path normalizedDateDir = dateDir.normalize();
        Path filePath = normalizedDateDir.resolve(uuid).normalize();
        if (!filePath.startsWith(rootPath)) {
            throw new SecurityException("Cannot store file outside root directory");
        }
        Files.createDirectories(normalizedDateDir);

        try (OutputStream outputStream = Files.newOutputStream(filePath, StandardOpenOption.CREATE_NEW)) {
            StreamUtils.copy(inputStream, outputStream);
        }
        return rootPath.relativize(filePath).toString();
    }

    private String getExtension(String rawFilename) {
        String filename = sanitizeFilename(rawFilename);
        if (filename.isEmpty()) {
            return "";
        }
        int lastIndex = filename.lastIndexOf('.');
        if (lastIndex <= 0 || lastIndex == filename.length() - 1) {
            return "";
        }
        String candidate = filename.substring(lastIndex + 1).toLowerCase(Locale.ROOT);
        if (!SAFE_EXTENSION_PATTERN.matcher(candidate).matches()
                || !ALLOWED_STORAGE_EXTENSIONS.contains(candidate)) {
            return "";
        }
        return candidate;
    }

    private String sanitizeFilename(String rawFilename) {
        if (rawFilename == null) {
            return "";
        }
        String cleaned = rawFilename.replaceAll("[\\p{Cntrl}]", "");
        int lastSlash = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'));
        if (lastSlash >= 0) {
            cleaned = cleaned.substring(lastSlash + 1);
        }
        cleaned = cleaned.trim();
        if (cleaned.isEmpty() || ".".equals(cleaned) || "..".equals(cleaned)) {
            return "";
        }
        return cleaned;
    }

    public boolean deleteDoc(String relativePath) throws java.io.IOException {
        if (relativePath == null || relativePath.isBlank()) {
            throw new IllegalArgumentException("Document storage path cannot be empty");
        }
        Path filePath = rootPath.resolve(relativePath).normalize();
        if (filePath.equals(rootPath) || !filePath.startsWith(rootPath)) {
            throw new SecurityException("Cannot delete file outside root directory");
        }
        return java.nio.file.Files.deleteIfExists(filePath);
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
        Path resolved = rootPath.resolve(relativePath).normalize();
        if (!resolved.startsWith(rootPath)) {
            throw new SecurityException("Cannot access file outside root directory");
        }
        return resolved;
    }
}
