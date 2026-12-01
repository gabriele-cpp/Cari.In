# Cari.in retrieval and reader service

This service uses the custom, domain-adapted MiniLM encoder from the Colab
checkpoint `checkpoints_encoder/skincare_minilm_custom` for dense retrieval,
combines it with BM25 using Reciprocal Rank Fusion (RRF), then extracts an
answer with the pretrained `deepset/roberta-base-squad2` reader.

Copy the complete `skincare_minilm_custom` folder from Google Drive into
`project-web/models/skincare_minilm_custom` on the VPS. The `models/` directory
is ignored by Git because model weights should not be committed to the repo.
Set `CUSTOM_ENCODER_PATH` if you store the checkpoint elsewhere. The reader is
downloaded from Hugging Face the first time the service starts.

From the `project-web` directory, install the Python packages once:

```powershell
py -m pip install -r reader_service/requirements.txt
```

Start the reader service in one terminal:

```powershell
py -m uvicorn reader_service.main:app --host 127.0.0.1 --port 8001
```

Start the Next.js app in another terminal with `npm run dev`. Its `/api/ask`
route forwards all reviews for the selected product. The retriever ranks them
and passes the top five to the reader. Both models use CPU when CUDA is
unavailable. The first startup can take several minutes while the reader is
downloaded and both models load.

For a remotely hosted reader, set `READER_API_URL` to the service's `/answer`
endpoint before starting or deploying Next.js.
