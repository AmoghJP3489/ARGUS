package com.supplychainai.riskai.risk.internal;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@AllArgsConstructor
@NoArgsConstructor
public class ArticlesDTO {
    private String articleId;
    private String articleText;
    private float[] articleEmbeddings;
}
