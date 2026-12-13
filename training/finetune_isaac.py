# Colab-ready fine-tuning recipe for Isaac
!pip -q install -U transformers datasets peft trl accelerate bitsandbytes

import os
from datasets import load_dataset
from transformers import AutoTokenizer, AutoModelForCausalLM, BitsAndBytesConfig, TrainingArguments
from peft import LoraConfig
from trl import SFTTrainer

MODEL = os.environ.get("BASE_MODEL", "meta-llama/Llama-3.1-8B-Instruct")
DATA = "isaac-intents.jsonl"
OUTPUT = "isaac-llama-adapter"

dataset = load_dataset("json", data_files=DATA, split="train")

def format_example(row):
    text = ""
    for m in row["messages"]:
        text += "<|" + m["role"] + "|>\n" + m["content"] + "\n"
    return {"text": text}

dataset = dataset.map(format_example)

tokenizer = AutoTokenizer.from_pretrained(MODEL, use_fast=True)
if tokenizer.pad_token is None:
    tokenizer.pad_token = tokenizer.eos_token

bnb = BitsAndBytesConfig(
    load_in_4bit=True,
    bnb_4bit_quant_type="nf4",
    bnb_4bit_compute_dtype="bfloat16",
    bnb_4bit_use_double_quant=True,
)

model = AutoModelForCausalLM.from_pretrained(MODEL, quantization_config=bnb, device_map="auto")

peft = LoraConfig(
    r=16, lora_alpha=32, lora_dropout=0.05, bias="none",
    task_type="CAUSAL_LM",
    target_modules=["q_proj","k_proj","v_proj","o_proj","gate_proj","up_proj","down_proj"],
)

args = TrainingArguments(
    output_dir=OUTPUT, num_train_epochs=3,
    per_device_train_batch_size=2, gradient_accumulation_steps=4,
    learning_rate=2e-4, logging_steps=5, save_strategy="epoch",
    fp16=False, bf16=True, report_to="none",
)

trainer = SFTTrainer(
    model=model, train_dataset=dataset, peft_config=peft,
    args=args, processing_class=tokenizer,
)
trainer.train()
trainer.save_model(OUTPUT)
tokenizer.save_pretrained(OUTPUT)
print("Adapter salvo em:", OUTPUT)
