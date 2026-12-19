FROM python:3.12-slim

WORKDIR /app
COPY server.py parser.js app.js index.html styles.css ./

ENV GTD_HOST=0.0.0.0
ENV GTD_PORT=8765
EXPOSE 8765

CMD ["python3", "server.py"]
