# Treinamento do Isaac

Este diretório contém um dataset inicial e uma receita compatível com Google Colab.

Objetivo: raciocínio, lógica, compreensão de contexto, português brasileiro informal, intenção e extração de datas, horários e valores.

Não use dados pessoais reais no dataset. Adicione exemplos anonimizados e variados.

O runtime usa Llama via Groq quando GROQ_API_KEY estiver configurada. O fine-tuning no Colab gera um adapter LoRA/QLoRA. O adapter não é obrigatório para o runtime funcionar.

Para treinar, abra finetune_isaac.py no Colab, envie isaac-intents.jsonl, ative GPU e execute. Depois avalie com exemplos que não estavam no treinamento.
