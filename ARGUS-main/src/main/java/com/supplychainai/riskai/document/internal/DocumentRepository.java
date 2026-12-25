package com.supplychainai.riskai.document.internal;

import org.bson.types.ObjectId;
import org.springframework.data.mongodb.repository.MongoRepository;

import com.supplychainai.riskai.document.DocumentMetadata;

public interface DocumentRepository extends MongoRepository<DocumentMetadata, ObjectId> {
}
