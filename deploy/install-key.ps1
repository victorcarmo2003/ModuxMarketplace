# Instala a chave pública ~/.ssh/modux_vm.pub na VM. Pede a senha da VM uma vez.
param([string]$Target = 'hakor@147.15.47.157')
$pub = Get-Content "$env:USERPROFILE\.ssh\modux_vm.pub" -Raw
$pub | ssh -o StrictHostKeyChecking=accept-new $Target "mkdir -p ~/.ssh && chmod 700 ~/.ssh && cat >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys && echo CHAVE_INSTALADA"
