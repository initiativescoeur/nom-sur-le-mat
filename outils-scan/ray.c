#include <stdio.h>
#include <stdlib.h>
#include <math.h>
// distance au dernier impact sur le toit, pour chaque direction (nx x ny), depuis C
int main(int c,char**v){int n=atoi(v[1]),NX=720,NY=360;float*T=malloc(n*36);fread(T,36,n,stdin);float C[3]={0,1.35,-5.6};float*O=malloc(4*NX*NY);
 #pragma omp parallel for
 for(int j=0;j<NY;j++)for(int i=0;i<NX;i++){double a=(i+.5)/NX*2*M_PI-M_PI,b=(j+.5)/NY*M_PI-M_PI/2,d[3]={cos(b)*cos(a),sin(b),cos(b)*sin(a)};double m=0;for(int k=0;k<n;k++){float*t=T+9*k;double e1[3],e2[3],p[3],s[3],q[3];for(int x=0;x<3;x++){e1[x]=t[3+x]-t[x];e2[x]=t[6+x]-t[x];s[x]=C[x]-t[x];}
 p[0]=d[1]*e2[2]-d[2]*e2[1];p[1]=d[2]*e2[0]-d[0]*e2[2];p[2]=d[0]*e2[1]-d[1]*e2[0];double D=e1[0]*p[0]+e1[1]*p[1]+e1[2]*p[2];if(fabs(D)<1e-10)continue;double u=(s[0]*p[0]+s[1]*p[1]+s[2]*p[2])/D;if(u<-1e-4||u>1.0001)continue;
 q[0]=s[1]*e1[2]-s[2]*e1[1];q[1]=s[2]*e1[0]-s[0]*e1[2];q[2]=s[0]*e1[1]-s[1]*e1[0];double w=(d[0]*q[0]+d[1]*q[1]+d[2]*q[2])/D;if(w<-1e-4||u+w>1.0001)continue;double tt=(e2[0]*q[0]+e2[1]*q[1]+e2[2]*q[2])/D;if(tt>m)m=tt;}O[j*NX+i]=m;}
 fwrite(O,4,NX*NY,stdout);}
