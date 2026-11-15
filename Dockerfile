# Mise en ligne de l'application (nécessaire pour débattre à plusieurs).
#   docker build -t economie2027 .
#   docker run -p 8000:8000 -v economie2027:/donnees economie2027
# Le volume /donnees garde les débats, les rencontres et l'historique des prix.
FROM python:3.12-slim

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend backend
COPY frontend frontend

ENV P2027_DOSSIER_COMMUNAUTE=/donnees/communaute \
    P2027_DOSSIER_CACHE=/donnees/cache
VOLUME /donnees
EXPOSE 8000
CMD ["python", "-m", "uvicorn", "backend.main:app", "--host", "0.0.0.0", "--port", "8000"]
