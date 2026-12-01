# Pretrained reader service

This local service runs the extractive reader selected in the NLP notebook:
`deepset/roberta-base-squad2`. The model is downloaded from Hugging Face the
first time the service starts, then cached by Transformers for later runs.

From the `project-web` directory, install the Python packages once:

```powershell
py -m pip install -r reader_service/requirements.txt
```

Start the reader service in one terminal:

```powershell
py -m uvicorn reader_service.main:app --host 127.0.0.1 --port 8001
```

Start the Next.js app in another terminal with `npm run dev`. Its `/api/ask`
route forwards the retrieved review snippets to this reader service. The reader
uses CPU when CUDA is unavailable. The first startup can take several minutes
while the model is downloaded and loaded.

For a remotely hosted reader, set `READER_API_URL` to the service's `/answer`
endpoint before starting or deploying Next.js.
