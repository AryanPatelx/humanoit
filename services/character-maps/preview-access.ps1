# Only create private state during setup. Reject existing broad ACLs without modifying them.
$ErrorActionPreference='Stop'
$account=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$sid=[Security.Principal.SecurityIdentifier]
if($env:CREATE_PROOF -eq '1' -and ![IO.Directory]::Exists($env:PROOF_ROOT)){
 $security=New-Object Security.AccessControl.DirectorySecurity
 $security.SetAccessRuleProtection($true,$false)
 $owner=[Security.Principal.WindowsIdentity]::GetCurrent().User
 $security.SetOwner($owner)
 $security.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($owner,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
 [void][IO.Directory]::CreateDirectory($env:PROOF_ROOT,$security)
}
foreach($name in @($env:PROOF_ROOT,$env:PROOF_FILE)){
 if(!$name){continue}
 if($name -eq $env:PROOF_FILE -and ![IO.File]::Exists($name)){continue}
 if(([IO.File]::GetAttributes($name) -band [IO.FileAttributes]::ReparsePoint) -ne 0){exit 5}
 $acl=Get-Acl -LiteralPath $name
 if($acl.GetOwner($sid).Value -ne $account){exit 2}
 $rules=$acl.GetAccessRules($true,$true,$sid)
 if(!$rules.Count){exit 3}
 foreach($rule in $rules){
  if($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Value -notin @($account,'S-1-5-18','S-1-5-32-544')){exit 4}
 }
}
'private'
