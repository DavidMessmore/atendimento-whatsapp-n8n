# WhatsApp customer service bot

**English** | [Português](README.pt-BR.md)

A bot that serves a small business's customers on WhatsApp: it shows the menu, takes orders, books tables, schedules appointments and answers common questions. **A person always makes the final confirmation.**

Built with [n8n](https://n8n.io), a visual automation tool. It runs on menus and fixed rules, **with no AI**.

![The customer writes on WhatsApp, the bot shows the options and takes the request, the team gets an email and decides, and the bot tells the customer](docs/imagens/fluxo-en.svg)

The bot itself, the code comments and the detailed guides are in Portuguese, because the project was made for Brazilian businesses.

## An example

1. Bia writes to the salon: "hi".
2. The bot shows the menu. She picks manicure, the day and one of the free times.
3. The bot takes the request and explains that the time is only valid once the salon confirms it.
4. The salon owner gets an email, opens the link and taps **Aceitar** (Accept).
5. Bia gets the confirmation on WhatsApp.

If Bia wants to talk to a person, the bot calls the team and stays quiet.

## What it does

Each feature is a block. Use only the ones the business needs:

| Block | What it does | Example |
|---|---|---|
| **Menu** | Shows products and prices | Bakery |
| **Order** | Builds the cart, calculates the total and the delivery fee | Bakery |
| **Table booking** | Shows times with free seats and books the table | Restaurant |
| **Appointment** | Shows the free times for each service | Salon |
| **Questions** | Answers address, opening hours, payment... | All |
| **Human support** | Hands the chat to a person, who replies from the same number | All |
| **Daily summary** | Sends the team the day's orders and the estimated WhatsApp cost | All |

## Can it be changed?

Yes. The project was made for that.

**In the settings only, without opening n8n**

- Turn orders, table bookings and appointments on or off, and choose what the menu shows
- Change the name, texts, prices, opening hours and delivery fees
- Keep the products in a Google Sheet or in the database
- Notify the team by email or Slack

**By editing n8n**

You can swap in parts that are not included. For example: notify the owner on Telegram or WhatsApp instead of email, or read the products from a system the business already uses. See [PERSONALIZAR.md](docs/PERSONALIZAR.md).

## The 6 workflows

| Workflow | What it does |
|---|---|
| `whatsapp-entrada` | Receives the WhatsApp messages |
| `simulador` | A chat screen for testing without WhatsApp |
| `atender-mensagem` | Works out what the customer wants and builds the reply |
| `dados` | Reads products and times, and saves the requests |
| `enviar` | Sends the reply to the customer and the notice to the team |
| `equipe` | Accept/Decline page, chat with the customer, dashboard, daily summary and failures |

To see the inside, follow one message from start to finish in [COMO-FUNCIONA.md](docs/COMO-FUNCIONA.md).

## Where it runs

The project is the same in both places; only the settings change.

| | On your PC | On a server (VPS) |
|---|---|---|
| **What for** | Testing and demos | Serving real customers |
| **Address** | Only on your PC; a tunnel connects WhatsApp | Its own domain with HTTPS |
| **Backup** | None | Every day, automatic |
| **Guide** | Right below | [IMPLANTACAO.md](docs/IMPLANTACAO.md) |

## Try it on your PC

You don't need a Meta account. You need Windows, with [Docker Desktop](https://www.docker.com/products/docker-desktop/) open. In PowerShell, in the project folder:

```powershell
.\scripts\criar-env.ps1          # creates the passwords (first time only)
.\scripts\subir.ps1              # starts everything
.\scripts\importar-catalogo.ps1  # loads the sample data
```

Open <http://localhost:5680> and create the n8n account, which exists only on your PC. Then install the workflows:

```powershell
.\scripts\n8n-import.ps1
```

Done. Open these two pages:

- **[Simulator](http://localhost:5680/webhook/simulador)**: place an order, as the customer.
- **[Dashboard](http://localhost:5680/webhook/painel)**: accept or decline it, as the owner.

The first example is a bakery. To see the restaurant or the salon (`salao`), run this. It replaces the data in the database:

```powershell
.\scripts\trocar-perfil.ps1 restaurante -ComExemplo
```

To stop without losing anything: `.\scripts\parar.ps1`.

## How it was tested

The tests were **local, in Docker, with no business account**:

- 116 automated tests of the rules: menu, total, fees, times and links. Plus the database ones: repeated order, last free slot and notices.
- Failures caused on purpose: database, n8n, email and WhatsApp going down in the middle of an order.
- Full conversations in the three examples, with WhatsApp, email and Slack simulated in the format of the official documentation.
- Google Sheets with a real spreadsheet. The schedule was tested with a simulated version of Google.
- The server version in Docker, with HTTPS, backup and restore.

**Not yet tested** with a real WhatsApp account or on a real VPS. Each business connects its own accounts.

## Security

- Passwords and keys stay only in the `.env` file, which does not go to Git.
- It uses only the official WhatsApp API, and refuses messages without Meta's signature.
- The n8n editor, the dashboard and the simulator are never open to the internet.
- There is a command to delete a customer's data on request (LGPD, Brazil's data protection law).

## Guides

In Portuguese:

| Guide | What for |
|---|---|
| [COMO-FUNCIONA.md](docs/COMO-FUNCIONA.md) | Understand the workflows |
| [PERSONALIZAR.md](docs/PERSONALIZAR.md) | Adapt it to another business |
| [CONECTAR.md](docs/CONECTAR.md) | Connect the spreadsheet, WhatsApp and the notices |
| [IMPLANTACAO.md](docs/IMPLANTACAO.md) | Install it on a server |
| [REFERENCIA.md](docs/REFERENCIA.md) | Commands, rules and common problems |
| [SPEC-1](docs/specs/SPEC-1-plano-basico.md) | The full project plan |

## What can still improve

This project is a demo. Before using it in a real business, I would do this:

- **Forgotten order:** if the team doesn't answer, the order waits forever and holds the slot. It still needs a reminder to the team and a deadline that frees the slot.
- **Total spending limit:** there is a message limit per customer, but not for the whole bot.
- **Dashboard link:** the link in the daily summary only opens on the PC. On the server, it gives an error.
- **Who decided:** it records that an order was accepted or declined, but not by whom.
- **n8n version:** update to the newest one and repeat the tests.
- **Real test:** use it with a WhatsApp account and on a real VPS.

## License

[MIT](LICENSE): you can use, change and share it, as long as you keep the copyright notice.
