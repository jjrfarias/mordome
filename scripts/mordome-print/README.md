# Mordomê Print para Windows x64

## Ativação por unidade

1. No PC que permanecerá ligado, instale as filas no Windows e confira uma página de teste de cada uma. Escolha a largura do papel e o corte no driver.
2. No Mordomê, entre na unidade correta e abra **Configurações → Impressoras**. Baixe e execute o MSI. O pacote instala por usuário, cria atalhos no menu Iniciar e na inicialização do Windows. Requer .NET Framework 4.8 e internet.
3. Abra **Mordomê Print** pelo menu Iniciar. Gere um código no painel e digite-o no aplicativo em até dez minutos. Nunca compartilhe o código. Confira o computador proposto antes de confirmar.
4. Escolha a impressora principal. Em **Destinos avançados**, altere apenas as exceções. Os produtos seguem as estações cadastradas. Uma estação com destino próprio tem prioridade sobre o canal. Itens do mesmo pedido com o mesmo destino saem juntos.
5. Salve e use **Imprimir teste**. Confira fisicamente o papel, a acentuação, a largura e o corte. O estado “Enviado ao Windows” confirma a entrega ao driver.
6. Atualize as telas antigas. Em uma mesa de teste, envie um pedido pelo celular e confirme a impressão antes de liberar a operação.

## Continuidade

O vínculo só muda quando o administrador confirma. Antes de trocar o PC, deixe as filas vazias e confira envios sem confirmação. A troca preserva o agente no banco, a fila e o histórico. A credencial anterior é revogada. O instalador não remove aplicativos ou tarefas antigas. Encerre o conector antigo após validar o novo. O serviço anterior não deve ser reativado com o novo vínculo em uso.

A central usa apenas HTTPS de saída para mordome.jordaoconsultoria.com. Fechar a janela mantém o aplicativo na área de notificação. Para encerrar, use **Sair** no ícone junto ao relógio. Mantenha o usuário conectado. Sair do Windows ou suspender o computador interrompe a impressão.

Se o Windows perder uma fila, reinstale-a com o mesmo nome. Os destinos dos pedidos de produção já gerados são preservados. Se o aplicativo perder a conexão após enviar, ele guarda a confirmação pendente protegida pelo Windows. Depois de dois minutos, um administrador com permissão de reimpressão pode conferir o histórico e resolver o envio. Reenviar um pedido com vários destinos repete todos os destinos. Nunca reenvie se uma parte já saiu. Itens cancelados ou alterados ficam para revisão.

## Publicação e manutenção

Aplique a migração 20261216230000_mordome_print antes de iniciar o servidor novo. O pacote fica em public/print-agent/MordomePrint.msi. Para gerar outro, use scripts/mordome-print/build.ps1 em Windows com .NET Framework e runtime .NET 8. Aumente a versão em Installer.wxs e MordomePrint.cs a cada lançamento e mantenha o UpgradeCode. O MSI faz atualização manual sobre uma versão anterior. Feche o aplicativo antes de atualizar.

A execução de scripts/mordome-print/check.ts requer PostgreSQL descartável em 127.0.0.1 com usuário print_test e todas as migrações aplicadas. O script cria dados de teste. Não use um banco operacional.
