# GTD client

The notes folder is read from `config.json`, which stays local and is not committed.

```sh
cp config.example.json config.json
```

Edit `folder` to the absolute path of the Joplin markdown files. `virtualHost` is the name nginx-proxy will answer for.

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

The board is served by nginx-proxy on port 80. With the example host, open http://gtd.localhost/

`config.json` is mounted into the container, and the notes folder is mounted at the same path it has on this machine. After changing `folder`, run `python3 compose.py up --build` again so the new path is mounted.

```sh
python3 compose.py down
```
