# ─────────────────────────────────────────────────────────────────────────────
#  ENTRAÎNEMENT QLoRA — Llama 3.2 3B → NER médical SILLAGE
#
#  À exécuter sur Google Colab (Runtime → Modifier le type → GPU T4).
#  Méthode : QLoRA 4-bit via Unsloth (2x plus rapide, tient sur T4 16 Go).
#
#  Étapes : upload data/train.jsonl + data/val.jsonl dans le Colab, puis
#  colle ce script dans une cellule (ou exécute bloc par bloc).
# ─────────────────────────────────────────────────────────────────────────────

# ╔═══ CELLULE 1 — Installation ═══════════════════════════════════════════════╗
# Une seule ligne : Unsloth tire automatiquement des versions compatibles
# de trl / transformers / peft. NE PAS épingler trl<0.9 (incompatible avec
# les transformers récents → erreur "unexpected keyword argument 'tokenizer'").
# !pip install -q unsloth
# ╚════════════════════════════════════════════════════════════════════════════╝

# ╔═══ CELLULE 2 — Chargement du modèle de base (4-bit) ═══════════════════════╗
from unsloth import FastLanguageModel
import torch

MAX_SEQ_LEN = 1024   # nos phrases sont courtes → 1024 largement suffisant

model, tokenizer = FastLanguageModel.from_pretrained(
    model_name     = "unsloth/Llama-3.2-3B-Instruct-bnb-4bit",
    max_seq_length = MAX_SEQ_LEN,
    dtype          = None,      # auto (float16 sur T4)
    load_in_4bit   = True,      # QLoRA
)

# Adaptateurs LoRA — on n'entraîne que ~1 % des poids
model = FastLanguageModel.get_peft_model(
    model,
    r                  = 16,
    target_modules     = ["q_proj", "k_proj", "v_proj", "o_proj",
                          "gate_proj", "up_proj", "down_proj"],
    lora_alpha         = 16,
    lora_dropout       = 0,
    bias               = "none",
    use_gradient_checkpointing = "unsloth",
    random_state       = 42,
)
# ╚════════════════════════════════════════════════════════════════════════════╝

# ╔═══ CELLULE 3 — Dataset (format chat Llama 3.2) ════════════════════════════╗
from datasets import load_dataset
from unsloth.chat_templates import get_chat_template, train_on_responses_only

tokenizer = get_chat_template(tokenizer, chat_template="llama-3.1")

def formatting(examples):
    texts = [
        tokenizer.apply_chat_template(m, tokenize=False, add_generation_prompt=False)
        for m in examples["messages"]
    ]
    return {"text": texts}

train_ds = load_dataset("json", data_files="train.jsonl", split="train").map(
    formatting, batched=True)
val_ds   = load_dataset("json", data_files="val.jsonl", split="train").map(
    formatting, batched=True)
# ╚════════════════════════════════════════════════════════════════════════════╝

# ╔═══ CELLULE 4 — Entraînement (SFT) ═════════════════════════════════════════╗
# trl récent : SFTConfig remplace TrainingArguments, et processing_class
# remplace tokenizer (qui n'est plus accepté par transformers récents).
from trl import SFTTrainer, SFTConfig
from unsloth.chat_templates import train_on_responses_only

trainer = SFTTrainer(
    model            = model,
    processing_class = tokenizer,
    train_dataset    = train_ds,
    eval_dataset     = val_ds,
    args = SFTConfig(
        dataset_text_field          = "text",
        max_seq_length              = MAX_SEQ_LEN,
        per_device_train_batch_size = 2,
        gradient_accumulation_steps = 4,   # batch effectif = 8
        warmup_steps                = 10,
        num_train_epochs            = 3,   # 3 passes suffisent sur données synthétiques
        learning_rate               = 2e-4,
        fp16                        = not torch.cuda.is_bf16_supported(),
        bf16                        = torch.cuda.is_bf16_supported(),
        logging_steps               = 20,
        eval_strategy               = "epoch",
        optim                       = "adamw_8bit",
        weight_decay                = 0.01,
        lr_scheduler_type           = "linear",
        seed                        = 42,
        output_dir                  = "outputs",
        report_to                   = "none",
    ),
)

# N'entraîne QUE sur la réponse de l'assistant (pas sur le prompt système)
trainer = train_on_responses_only(
    trainer,
    instruction_part = "<|start_header_id|>user<|end_header_id|>\n\n",
    response_part    = "<|start_header_id|>assistant<|end_header_id|>\n\n",
)

trainer.train()
# ╚════════════════════════════════════════════════════════════════════════════╝

# ╔═══ CELLULE 5 — Test rapide ════════════════════════════════════════════════╗
FastLanguageModel.for_inference(model)

SYSTEM = open("/dev/stdin").read() if False else (
    "Tu es un assistant NLP médical pour le système SILLAGE. Analyse la phrase "
    "saisie par un personnel hospitalier et extrais les données structurées en JSON.\n\n"
    "Le JSON doit contenir uniquement les champs pertinents parmi :\n"
    "patient, action, medicament, dose, voie, frequence, diagnostic, examen, "
    "allergie, note, service, priorite, chambre.\n\n"
    "Règles :\n"
    "- \"voie\" : Per os | IV | IM | SC | Inhalé | Topique\n"
    "- \"priorite\" : normale | urgente | STAT\n"
    "- \"action\" : prescrire | stopper | modifier | transfert | signaler | planifier\n"
    "- Ne renvoie QUE le JSON, sans backticks ni explication."
)

def test(phrase):
    msgs = [{"role": "system", "content": SYSTEM},
            {"role": "user", "content": phrase}]
    inputs = tokenizer.apply_chat_template(
        msgs, tokenize=True, add_generation_prompt=True, return_tensors="pt"
    ).to("cuda")
    out = model.generate(input_ids=inputs, max_new_tokens=128, temperature=0.1, do_sample=False)
    print(phrase, "\n→", tokenizer.decode(out[0][inputs.shape[1]:], skip_special_tokens=True), "\n")

test("Prescrire 1g de Doliprane per os 3x/jour pour Mme Durand")
test("Transférer le patient Bernard en réanimation, priorité haute")
test("Arrêter le Coumadine pour M. Lopez — saignement")
# ╚════════════════════════════════════════════════════════════════════════════╝

# ╔═══ CELLULE 6 — Export GGUF pour Ollama ════════════════════════════════════╗
# Fusionne LoRA + base et quantifie en q4_k_m (~2 Go, parfait pour CPU local)
model.save_pretrained_gguf("sillage-nlp-gguf", tokenizer, quantization_method="q4_k_m")

# Puis télécharge le .gguf généré :
#   from google.colab import files
#   files.download("sillage-nlp-gguf/unsloth.Q4_K_M.gguf")
# ╚════════════════════════════════════════════════════════════════════════════╝
