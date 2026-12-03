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

On the VM, the systemd service runs the API on `127.0.0.1:8001`; Caddy
publishes it over HTTPS. PostgreSQL also runs on this VM and listens only on
`127.0.0.1:5432`.

Start the reader service locally for development:

```powershell
py -m uvicorn reader_service.main:app --host 127.0.0.1 --port 8001
```

The Next.js app calls the protected VM catalog endpoints for products and
reviews. Its `/api/ask` route forwards the selected product's reviews to the
reader. The retriever ranks them and passes the top five to the reader. Both
models use CPU when CUDA is unavailable. The first startup can take several
minutes while the reader is downloaded and both models load.

Configure these variables in the VM-only `/etc/cari-reader.env` file:

- `DATABASE_URL`: connection string for the local PostgreSQL database.
- `VM_API_KEY`: long random shared key required by catalog and `/answer` routes.

Set `CATALOG_API_URL` (base HTTPS URL), `READER_API_URL` (the `/answer` URL),
and the same `VM_API_KEY` in Netlify. Never expose `DATABASE_URL` to Netlify or
open port 5432 in the VM firewall. The web server communicates with PostgreSQL
only through the authenticated FastAPI service.

To create the database and import the curated JSON data, follow the VM setup
instructions in the root `README.md`.
