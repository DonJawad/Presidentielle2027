# Image de l'application, utilisée pour la mise en ligne (Render, voir render.yaml)
# et pour lancer l'appli en local avec Docker :
#   docker build -t economie2027 .
#   docker run -p 8000:8000 -e DATABASE_URL=postgresql://... economie2027
# Toutes les données (débats, rencontres, historique des prix…) sont dans la base
# PostgreSQL désignée par DATABASE_URL : le conteneur lui-même ne garde rien.
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    P2027_DOSSIER_CACHE=/tmp/cache

WORKDIR /app
COPY requirements.txt .
RUN pip install -r requirements.txt
COPY backend backend
COPY frontend frontend

EXPOSE 8000
# L'hébergeur impose le port avec la variable PORT ; 8000 sinon.
# --proxy-headers : l'appli est derrière le proxy HTTPS de l'hébergeur.
CMD ["sh", "-c", "exec python -m uvicorn backend.main:app --host 0.0.0.0 --port ${PORT:-8000} --proxy-headers --forwarded-allow-ips='*'"]
