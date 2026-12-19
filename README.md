# GTD client

The notes folder is read from `config.json`, which stays local and is not committed.

```sh
cp config.example.json config.json
```

Edit `folder` to the absolute path of the Joplin markdown files.

## Local

```sh
python3 server.py
```

Then open http://127.0.0.1:8765/

## Docker

Docker has to be running. Then:

```sh
python3 compose.py up --build
```

The compose file joins the existing external Docker network named `proxy`. It does not start nginx-proxy. `VIRTUAL_HOST` and `LETSENCRYPT_HOST` in `docker-compose.yml` are placeholders.

`config.json` is mounted into the container, and the notes folder is mounted at the same path it has on this machine. After changing `folder`, run `python3 compose.py up --build` again so the new path is mounted.

```sh
python3 compose.py down
```
