# WestAuto Academy: быстрый деплой через Docker

## 1. На сервере установить Docker

```bash
sudo apt update
sudo apt install -y docker.io docker-compose-plugin nginx
sudo systemctl enable --now docker
```

## 2. Загрузить проект на сервер

Вариант проще всего: залить папку проекта в `/opt/westauto-academy`.

На сервере должна быть структура:

```text
/opt/westauto-academy
  Dockerfile
  docker-compose.yml
  westauto-academy-app
  westauto-gitbook
```

## 3. Поменять пароль

Открыть файл:

```bash
nano /opt/westauto-academy/docker-compose.yml
```

Заменить:

```text
CHANGE_ME_PASSWORD
```

на нормальный пароль.

## 4. Запустить

```bash
cd /opt/westauto-academy
sudo docker compose up -d --build
```

Проверить:

```bash
sudo docker compose logs -f
```

Открыть локально на сервере:

```text
http://127.0.0.1:4173
```

## 5. Подключить домен через Nginx

Создать конфиг:

```bash
sudo nano /etc/nginx/sites-available/westauto-academy
```

Вставить:

```nginx
server {
    listen 80;
    server_name academy.your-domain.com;

    location / {
        proxy_pass http://127.0.0.1:4173;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Включить:

```bash
sudo ln -s /etc/nginx/sites-available/westauto-academy /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
```

## 6. HTTPS

```bash
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d academy.your-domain.com
```

## 7. Вход

```text
login: admin
password: пароль из docker-compose.yml
```

После входа создай нового admin-пользователя и удали/не используй стартовый доступ.

